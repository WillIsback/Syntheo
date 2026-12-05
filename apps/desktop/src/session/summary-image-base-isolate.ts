// Prépasse des repères d'image de la base du lot 0.8.4 (avant la suite de
// l'issue 804), recopiée telle quelle sous un autre nom : c'est une des deux
// références du filet (`summary-image-fallback`). Elle réindente sous un
// élément de liste le repère qui le continue par paresse ; la sortie de la
// suite ne doit jamais rendre moins bien qu'elle. Ne pas corriger ici : une
// différence avec la base fausserait la comparaison.

const MARKER_LINE = /^[ \t]*\\?\[\s*image(?:\s+\d+)?\s*\\?\]\s*$/i;
// La queue `[\s\S]*` lit tout, retour chariot et U+2028 compris : le motif
// ne peut pas échouer après coup et réessayer (issue 804).
const FENCE = /^([ \t]*)(`{3,}|~{3,})([\s\S]*)$/;
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
// Filet (« - - - », « * * * », « ___ ») : jamais un élément de liste ; à la
// marge, il ferme les listes ouvertes.
const THEMATIC_BREAK = /^ {0,3}([-*_])(?: *\1){2,} *$/;

/**
 * Sépare le préfixe de citation (« > », « > > », « > » dans un élément de
 * liste) du reste de la ligne. Lecture caractère par caractère, sans motif :
 * l'ancien motif lisait de deux façons l'espace entre deux « > » et
 * réessayait toutes les combinaisons sur une ligne finissant par un
 * caractère que « . » ne lit pas (2^n essais pour n citations imbriquées).
 * `maxDepth` borne le nombre de niveaux retirés.
 */
function splitQuotePrefix(
  line: string,
  maxDepth = Number.POSITIVE_INFINITY,
): {
  prefix: string;
  rest: string;
  depth: number;
} {
  let end = 0;
  let depth = 0;
  while (depth < maxDepth) {
    let cursor = end;
    while (cursor < line.length && cursor - end < 3 && line[cursor] === " ") {
      cursor++;
    }
    if (line[cursor] !== ">") break;
    cursor++;
    if (line[cursor] === " ") cursor++;
    end = cursor;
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
function indentation(text: string, start = 0): number {
  let column = start;
  for (const char of text) {
    if (char === " ") column++;
    else if (char === "\t") column += 4 - (column % 4);
    else break;
  }
  return column - start;
}

/**
 * Le texte (sans retrait) commence un titre, un filet ou un bloc délimité,
 * qui interrompent un paragraphe.
 */
function startsBlockText(text: string): boolean {
  const fence = FENCE.exec(text);
  return (
    /^#{1,6}(?:[ \t]|$)/.test(text) ||
    THEMATIC_BREAK.test(text) ||
    (fence !== null && !(fence[2][0] === "`" && fence[3].includes("`")))
  );
}

/**
 * Entoure de lignes vides toute ligne qui n'est qu'un repère, hors code : un
 * simple saut de ligne collerait le repère au paragraphe voisin (« Intro
 * [Image 1] Suite »), où il ne serait plus reconnu.
 *
 * La ligne peut être dans une citation (les lignes vides reprennent alors
 * son préfixe « > ») ou dans un élément de liste, imbriqué compris. Quatre
 * espaces de plus que la colonne du contenu de l'élément ouvert (ou que la
 * marge, hors liste) font un bloc de code indenté en CommonMark : ces
 * lignes ne sont jamais touchées, pas plus que celles d'un bloc délimité.
 *
 * Un repère collé à un élément de liste, moins indenté que son contenu, en
 * est la continuation paresseuse : il est indenté à la colonne de ce
 * contenu, pour rester dans l'élément une fois isolé. Une ligne vide
 * fermerait sinon l'élément, la liste serait coupée et les lignes suivantes
 * de l'élément pourraient devenir du code (issue 804).
 */
export function isolateLikeBase(input: string): string {
  // Fins de ligne CRLF ou CR : markdown-it les ramène à « \n », la prépasse
  // doit lire les mêmes lignes que lui.
  const markdown = input.replace(/\r\n?/g, "\n");
  if (!/\[\s*image/i.test(markdown)) return markdown;

  const out: string[] = [];
  // `column` : colonne du contenu du conteneur à l'ouverture ; la clôture
  // n'a pas plus de trois espaces de retrait au-delà (markdown-it).
  let fence: {
    char: string;
    length: number;
    depth: number;
    column: number;
  } | null = null;
  // Éléments de liste ouverts, du plus externe au plus interne, pour la
  // profondeur de citation `depth` : colonne du contenu et retrait de la
  // puce.
  let items: { column: number; marker: number }[] = [];
  let depth = 0;
  // La ligne précédente, collée, est du texte de paragraphe : une ligne sans
  // début de bloc la continue (paresse CommonMark) sans rien fermer, et une
  // ligne de code indenté n'y commence rien.
  let paragraph = false;
  // La ligne précédente était un élément de liste vide (« - », « 1. »).
  let emptyItem = false;
  let separatorAfter: string | null = null;

  const isBlank = (line: string) => splitQuotePrefix(line).rest.trim() === "";
  const innerColumn = () =>
    items.length > 0 ? items[items.length - 1].column : 0;
  // Ferme les éléments dont le contenu est plus à droite que `indent`.
  const closeItems = (indent: number) => {
    while (items.length > 0 && items[items.length - 1].column > indent) {
      items.pop();
    }
  };

  for (const line of markdown.split("\n")) {
    const { prefix, rest, depth: lineDepth } = splitQuotePrefix(line);
    const blank = rest.trim() === "";
    if (separatorAfter !== null && !blank) {
      // La ligne vide après le repère, comme une ligne vide du texte.
      out.push(separatorAfter);
      paragraph = false;
    }
    separatorAfter = null;
    const afterEmptyItem = emptyItem;
    emptyItem = false;
    let closedByOutdent = false;

    if (fence && lineDepth >= fence.depth) {
      // Bloc ouvert : seuls ses propres niveaux de citation sont retirés ;
      // un « > » de plus, assez indenté, est du code (issue 804).
      const inner = splitQuotePrefix(line, fence.depth).rest;
      const innerIndent = indentation(inner, line.length - inner.length);
      if (blank || innerIndent >= fence.column) {
        const fenceMatch = FENCE.exec(inner);
        // Seule une ligne de même profondeur de citation ferme le bloc.
        if (
          fenceMatch &&
          lineDepth === fence.depth &&
          innerIndent - fence.column <= 3 &&
          fenceMatch[2][0] === fence.char &&
          fenceMatch[2].length >= fence.length &&
          fenceMatch[3].trim() === ""
        ) {
          fence = null;
        }
        out.push(line);
        continue;
      }
      // Moins indentée que le contenu de l'élément qui l'a ouvert, la ligne
      // ferme cet élément et son bloc délimité : ce n'est pas une clôture.
      fence = null;
      closedByOutdent = true;
      closeItems(innerIndent);
    }
    if (lineDepth !== depth) {
      // Changement de citation : la ligne commence un nouveau bloc (la
      // continuation paresseuse d'une citation n'est pas suivie).
      items = [];
      depth = lineDepth;
      paragraph = false;
      if (fence && lineDepth < fence.depth) fence = null;
    }
    if (blank) {
      // Un élément vide suivi d'une ligne vide est fermé : un élément ne
      // commence que par une seule ligne vide.
      if (afterEmptyItem) items.pop();
      paragraph = false;
      out.push(line);
      continue;
    }

    const indent = indentation(rest, prefix.length);
    // Quatre colonnes ou plus au-delà du contenu de l'élément le plus
    // interne : code indenté, ou suite d'un paragraphe ouvert. Rien ne
    // s'ouvre ni ne se ferme.
    if (indent - innerColumn() > 3) {
      out.push(line);
      continue;
    }

    const content = rest.trimStart();
    const fenceMatch = FENCE.exec(rest);
    const opensFence =
      fenceMatch !== null &&
      !(fenceMatch[2][0] === "`" && fenceMatch[3].includes("`"));
    const thematicBreak = THEMATIC_BREAK.test(rest);
    // Soulignement d'un titre (« Texte », puis « - » ou « === ») : le
    // paragraphe devient un titre, ce n'est pas un élément de liste.
    if (
      paragraph &&
      indent >= innerColumn() &&
      /^(?:-+|=+)[ \t]*$/.test(content)
    ) {
      paragraph = false;
      out.push(line);
      continue;
    }
    let listItem = thematicBreak ? null : LIST_ITEM.exec(rest);
    if (listItem) {
      const empty = rest.slice(listItem[0].length).trim() === "";
      const inner = items[items.length - 1];
      // Règles de markdown-it : après un paragraphe du même conteneur, un
      // élément vide ou numéroté autrement qu'à 1 ne commence pas de liste ;
      // quatre colonnes au-delà de la puce de la liste en cours, la ligne
      // continue le paragraphe.
      if (
        (paragraph &&
          indent >= innerColumn() &&
          (empty ||
            (/^\d/.test(listItem[2]) &&
              Number.parseInt(listItem[2], 10) !== 1))) ||
        (paragraph &&
          inner !== undefined &&
          indent < inner.column &&
          indent - inner.marker >= 4)
      ) {
        listItem = null;
      }
    }
    const startsBlock = listItem !== null || startsBlockText(content);
    // Ligne collée à un paragraphe sans début de bloc : elle le continue,
    // aucun élément ne se ferme.
    const lazy = paragraph && !startsBlock && indent < innerColumn();
    if (!paragraph || startsBlock) {
      closeItems(indent);
      // Dans le conteneur qui reste, la ligne peut être du code indenté.
      if (indent - innerColumn() > 3) {
        paragraph = false;
        out.push(line);
        continue;
      }
    }

    if (opensFence) {
      fence = {
        char: fenceMatch[2][0],
        length: fenceMatch[2].length,
        depth: lineDepth,
        column: innerColumn(),
      };
      paragraph = false;
      out.push(line);
      continue;
    }

    if (listItem) {
      const spaces = listItem[3].length;
      items.push({
        column:
          indent +
          listItem[2].length +
          (spaces >= 1 && spaces <= 4 ? spaces : 1),
        marker: indent,
      });
      const itemText = rest.slice(listItem[0].length).trim();
      emptyItem = itemText === "";
      // Contenu de l'élément : un paragraphe, sauf titre, filet ou bloc
      // délimité (ce dernier n'est pas suivi, limite connue).
      paragraph = !emptyItem && !startsBlockText(itemText);
    } else if (startsBlock) {
      paragraph = false;
    } else if (MARKER_LINE.test(rest)) {
      const separator = prefix.trimEnd();
      if (lazy) {
        // Continuation paresseuse : le repère est indenté à la colonne du
        // contenu de l'élément, qui reste ouvert après la ligne vide.
        out.push(separator);
        out.push(prefix + " ".repeat(innerColumn()) + content);
        separatorAfter = separator;
        paragraph = false;
        continue;
      }
      // Pas de ligne vide avant le repère quand il commence déjà un bloc :
      // - il ferme un bloc délimité, qui ne se continue jamais par paresse,
      //   et markdown-it garderait la ligne vide dans le code ;
      // - il est la première ligne d'un élément vide, qu'une ligne vide
      //   fermerait.
      if (
        out.length > 0 &&
        !isBlank(out[out.length - 1]) &&
        !closedByOutdent &&
        !afterEmptyItem
      ) {
        out.push(separator);
      }
      separatorAfter = separator;
      paragraph = false;
    } else {
      paragraph = true;
    }
    out.push(line);
  }

  return out.join("\n");
}
