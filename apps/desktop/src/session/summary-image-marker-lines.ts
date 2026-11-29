// Lecture ligne à ligne du Markdown de la synthèse pour la prépasse des
// repères d'image (issue 804) : préfixe de citation, retrait, débuts de
// bloc, tableau. Règles de markdown-it, que `md2json` applique ensuite.

export const MARKER_LINE = /^[ \t]*\\?\[\s*image(?:\s+\d+)?\s*\\?\]\s*$/i;
// La queue `[\s\S]*` lit tout, retour chariot et U+2028 compris : le motif
// ne peut pas échouer après coup et réessayer (issue 804).
export const FENCE = /^([ \t]*)(`{3,}|~{3,})([\s\S]*)$/;
// Puce ou numéro, lu sur le texte sans retrait : un retrait fait de
// tabulations n'empêche pas l'élément (issue 804).
export const LIST_ITEM = /^([-*+]|\d{1,9}[.)])([ \t]+|$)/;
// Filet (« - - - », « * * * », « ___ ») : jamais un élément de liste ; à la
// marge, il ferme les listes ouvertes.
export const THEMATIC_BREAK = /^ {0,3}([-*_])(?: *\1){2,} *$/;
// Ligne de séparation d'un tableau (« | - | :-: | », « --|-- ») ;
// définition de lien (« [a]: https://… »), qui n'interrompt pas un
// paragraphe.
const TABLE_DELIMITER = /^(?!-[ \t])[|:-][|:\- \t]*$/;
const LINK_LABEL = /^\[(?:[^\]\\]|\\.)+\]:/;
const LINK_TARGET = /^\S+(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/;
// Imbrication maximale lue sur une ligne, celle de markdown-it.
export const MAX_NESTING = 100;

/**
 * Sépare le préfixe de citation (« > », « > > », « > » dans un élément de
 * liste) du reste de la ligne. Lecture caractère par caractère, sans motif :
 * l'ancien motif lisait de deux façons l'espace entre deux « > » et
 * réessayait toutes les combinaisons sur une ligne finissant par un
 * caractère que « . » ne lit pas (2^n essais pour n citations imbriquées).
 * Le retrait devant un « > » compte en colonnes, tabulations comprises
 * (au plus trois, plus l'espace facultative du « > » précédent quand une
 * tabulation la tient) ; dans les `openDepth` citations déjà ouvertes
 * par la ligne précédente, un « > » continue la citation quel que soit son
 * retrait (markdown-it). `maxDepth` borne le nombre de niveaux retirés.
 */
export function splitQuotePrefix(
  line: string,
  maxDepth = Number.POSITIVE_INFINITY,
  openDepth = 0,
): {
  prefix: string;
  rest: string;
  depth: number;
} {
  let end = 0;
  let depth = 0;
  let column = 0;
  let allowed = 3;
  while (depth < maxDepth) {
    let cursor = end;
    let next = column;
    while (line[cursor] === " " || line[cursor] === "\t") {
      next = line[cursor] === " " ? next + 1 : next + 4 - (next % 4);
      if (depth >= openDepth && next - column > allowed) break;
      cursor++;
    }
    if (line[cursor] !== ">") break;
    cursor++;
    next++;
    allowed = 3;
    if (line[cursor] === " ") {
      cursor++;
      next++;
    } else if (line[cursor] === "\t") {
      allowed = 4;
    }
    end = cursor;
    column = next;
    depth++;
  }
  return { prefix: line.slice(0, end), rest: line.slice(end), depth };
}

/**
 * Colonne du premier caractère non blanc, comptée depuis `start`, la
 * colonne où commence le texte (après un préfixe de citation) : une
 * tabulation avance à la colonne multiple de quatre suivante de la ligne
 * entière (CommonMark).
 */
export function indentation(text: string, start = 0): number {
  let column = start;
  for (const char of text) {
    if (char === " ") column++;
    else if (char === "\t") column += 4 - (column % 4);
    else break;
  }
  return column - start;
}

/**
 * Retrait du texte qui suit le préfixe de citation, et colonne de la ligne
 * où ce texte commence (colonne 0 du retrait). Une tabulation juste après
 * « > » perd une colonne, l'espace facultative du « > » (markdown-it).
 */
export function textIndent(
  prefix: string,
  rest: string,
): { indent: number; base: number } {
  const shift = prefix.endsWith(">") && rest.startsWith("\t") ? 1 : 0;
  // Colonne après le préfixe, tabulations comprises.
  let column = 0;
  for (const char of prefix) column += char === "\t" ? 4 - (column % 4) : 1;
  return {
    indent: indentation(rest, column) - shift,
    base: column + shift,
  };
}

/**
 * Le texte (sans retrait) commence un titre, un filet ou un bloc délimité,
 * qui interrompent un paragraphe.
 */
export function startsBlockText(text: string): boolean {
  const fence = FENCE.exec(text);
  return (
    /^#{1,6}(?:[ \t]|$)/.test(text) ||
    THEMATIC_BREAK.test(text) ||
    (fence !== null && !(fence[2][0] === "`" && fence[3].includes("`")))
  );
}

/**
 * Le texte (sans retrait) d'un début de bloc ouvre un paragraphe ; pas un
 * texte vide (citation vide, « 1. > »).
 */
export function opensParagraph(text: string, nextLine?: string): boolean {
  return (
    text !== "" && !startsBlockText(text) && !linkDefinition(text, nextLine)
  );
}

/**
 * Définition de lien (« [a]: https://… "titre" ») : une adresse sans
 * blanc, sur la ligne ou seule sur la suivante (`nextLine`), puis au plus
 * un titre. Sinon le texte est un paragraphe (markdown-it).
 */
/** Définition de lien dont l'adresse est seule sur la ligne suivante. */
export function definitionOnTwoLines(text: string, nextLine?: string): boolean {
  const match = LINK_LABEL.exec(text);
  return (
    match !== null &&
    text.slice(match[0].length).trim() === "" &&
    linkDefinition(text, nextLine)
  );
}

export function linkDefinition(text: string, nextLine?: string): boolean {
  const match = LINK_LABEL.exec(text);
  if (!match) return false;
  const after = text.slice(match[0].length).trim();
  if (after === "") {
    const target = nextLine?.trim() ?? "";
    return (
      /^[^\s>]\S*$/.test(target) &&
      !LIST_ITEM.test(target) &&
      !startsBlockText(target)
    );
  }
  return LINK_TARGET.test(after);
}

/**
 * Texte d'une citation ouverte sur la ligne d'un élément, sans ses « > »
 * ni les puces des éléments qu'elle ouvre (« > 1. a » : « a »).
 */
export function quotedText(text: string): string {
  let rest = splitQuotePrefix(text).rest.trim();
  for (let level = 0; level < MAX_NESTING; level++) {
    const item = THEMATIC_BREAK.test(rest) ? null : LIST_ITEM.exec(rest);
    if (!item) break;
    rest = rest.slice(item[0].length).trim();
  }
  return rest;
}

/** Cellules d'une ligne de tableau, bords vides retirés. */
export function tableCells(text: string): string[] {
  const cells = text.trim().split("|");
  if (cells[0].trim() === "") cells.shift();
  if (cells.length > 0 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells;
}

/**
 * La ligne est la séparation d'un tableau dont l'en-tête, la ligne de
 * paragraphe précédente, a `header` cellules (markdown-it).
 */
export function delimitsTable(text: string, header: number): boolean {
  if (header === 0 || !TABLE_DELIMITER.test(text)) return false;
  const cells = tableCells(text);
  return (
    cells.length === header &&
    cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
  );
}

/**
 * La ligne, moins citée que le paragraphe ouvert de `levels` niveaux, le
 * continue par paresse : ni repère (sauf en retrait de quatre colonnes ou
 * plus, où il reste tel quel), ni début de bloc. Dans une citation,
 * tout élément de liste l'interrompt, vide ou numéroté autrement qu'à 1
 * compris (markdown-it).
 */
export function continuesQuoteParagraph(
  content: string,
  indent: number,
  levels: number,
): boolean {
  if (indent > 3) return levels < 2 || !breaksQuotes(content);
  return !MARKER_LINE.test(content) && !breaksQuotes(content);
}

/**
 * Élément de liste ou début de bloc. Moins citée de deux niveaux ou plus
 * que le paragraphe ouvert, une telle ligne le ferme même indentée de
 * quatre colonnes, et devient du code (markdown-it : la citation interne
 * ne voit plus le retrait d'une ligne paresseuse).
 */
export function breaksQuotes(content: string): boolean {
  return LIST_ITEM.test(content) || startsBlockText(content);
}
