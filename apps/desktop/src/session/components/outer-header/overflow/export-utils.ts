import {
  imageDestination,
  type MarkdownImage,
  protectMarkdownImages,
  replaceMarkdownLinks,
  scanMarkdown,
  unescapeMarkdown,
} from "./markdown-images";

// Image jointe (`attachment://`) : son adresse ne se lit pas hors de Syntheo.
// Les exports .txt, .md et .org n'en gardent que le texte alternatif (issue
// 807) ; seules les sorties vers les agents (CLI, MCP, webhook) gardent
// l'adresse.
function isAttachment(image: MarkdownImage): boolean {
  return /^attachment:\/\//i.test(imageDestination(image.rawDestination));
}

// Image jointe sans texte alternatif, seule sur sa ligne : elle part avec
// les sauts de ligne qui l'entourent, ramenés à deux au plus, et à aucun en
// tête ou en fin de texte. Le .txt rend la même chose (image sans rendu, puis
// suites de sauts de ligne réduites et texte rogné). Ailleurs (phrase,
// élément de liste, lien), l'image ne laisse simplement rien. Le code n'est
// pas lu. Les sauts de ligne retirés s'additionnent sur une suite d'images
// et ne sont rendus qu'avant le texte gardé qui suit : plusieurs images à la
// suite laissent donc deux sauts de ligne au plus, comme une seule.
function dropBareAttachmentLines(content: string): string {
  let out = "";
  let last = 0;
  let removed = 0;
  const keep = (text: string) => {
    if (text === "") return;
    if (out !== "") out += "\n".repeat(Math.min(2, removed));
    out += text;
    removed = 0;
  };
  for (const image of scanMarkdown(content).images) {
    const alone =
      (image.start === 0 || content[image.start - 1] === "\n") &&
      (image.end === content.length || content[image.end] === "\n");
    if (!alone || image.rawAlt !== "" || !isAttachment(image)) continue;
    let start = image.start;
    while (start > last && content[start - 1] === "\n") start--;
    let end = image.end;
    while (content[end] === "\n") end++;
    keep(content.slice(last, start));
    removed += image.start - start + end - image.end;
    last = end;
  }
  keep(content.slice(last));
  return out;
}

// Début de ligne en Markdown : des blancs, puis des marques de liste ou de
// citation. Le texte d'un élément de liste ou d'une citation y ouvre aussi un
// bloc (titre, liste imbriquée). Lue depuis le début de la ligne courante.
const MARKDOWN_LINE_OPENING =
  /[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+|>[ \t]*)*$/y;

function opensMarkdownLine(out: string, lineStart: number): boolean {
  MARKDOWN_LINE_OPENING.lastIndex = lineStart;
  return MARKDOWN_LINE_OPENING.test(out);
}

// Marque de début de ligne qu'un texte alternatif peut porter, hors de celles
// que json2md échappe déjà (`*`, `_`, `` ` ``, `~`) : titre, citation, liste,
// soulignement de titre.
const MARKDOWN_LINE_MARK = /^([#>+=-]|\d+(?=[.)]))/;

// Ligne de texte alternatif qui ouvre une ligne en .md : ses blancs de tête
// sont retirés (quatre espaces ou une tabulation en feraient un bloc de code,
// où la barre ajoutée se lirait), puis sa marque est échappée.
function openMarkdownLine(line: string): string {
  return line
    .replace(/^[ \t]+/, "")
    .replace(MARKDOWN_LINE_MARK, (mark: string) =>
      /\d/.test(mark[0] ?? "") ? `${mark}\\` : `\\${mark}`,
    );
}

// Ligne de tableau telle que json2md l'écrit (« | a | b | »), après
// d'éventuelles marques de liste ou de citation.
const TABLE_ROW_OPENING = /^[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+|>[ \t]*)*\|/;

// Ligne de séparation d'un tableau (« | --- | :-: | »), même préfixe.
const TABLE_DELIMITER_ROW =
  /^[ \t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+|>[ \t]*)*\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/;

type LineBlock = { start: number; end: number; isTable: boolean };

function lineEnd(source: string, start: number): number {
  const newline = source.indexOf("\n", start);
  return newline < 0 ? source.length : newline;
}

// Bloc de lignes en « | » qui entoure la ligne commençant à `start`. Il
// n'est un tableau que s'il porte une ligne de séparation : un paragraphe
// qui commence par « | » n'en est pas un, et son « <br> » reste un texte.
function tableBlockAt(source: string, start: number): LineBlock {
  const isRow = (from: number) =>
    TABLE_ROW_OPENING.test(source.slice(from, lineEnd(source, from)));
  if (!isRow(start)) {
    return { start, end: lineEnd(source, start) + 1, isTable: false };
  }
  let blockStart = start;
  while (blockStart > 0) {
    // `lastIndexOf` lirait l'indice 0 pour un indice négatif : la ligne
    // précédant celle qui commence à 1 commence à 0.
    const previous =
      blockStart < 2 ? 0 : source.lastIndexOf("\n", blockStart - 2) + 1;
    if (!isRow(previous)) break;
    blockStart = previous;
  }
  let isTable = false;
  let from = blockStart;
  while (from <= source.length && isRow(from)) {
    const end = lineEnd(source, from);
    if (TABLE_DELIMITER_ROW.test(source.slice(from, end))) isTable = true;
    from = end + 1;
  }
  return { start: blockStart, end: from, isTable };
}

// Saut de ligne d'une cellule, tel qu'escapeTableCell l'écrit ; un « <br> »
// littéral y est déjà échappé (« \<br> »).
const CELL_BREAK = "<br>";

// Chevrons ouvrants échappés (issue 807) : seul un chevron précédé d'un
// nombre pair de barres obliques inverses l'est encore, sinon la barre
// ajoutée s'échapperait elle-même et rendrait au chevron sa valeur HTML
// (« a\\<br>b »). Dans une cellule de tableau, le « <br> » non échappé est le
// saut de ligne posé par escapeTableCell : il reste tel quel. Balayage à la
// main, linéaire, sans lookbehind.
function escapeAngles(alt: string, inTableRow: boolean): string {
  let out = "";
  let backslashes = 0;
  for (let index = 0; index < alt.length; index += 1) {
    const char = alt[index];
    if (
      char === "<" &&
      backslashes % 2 === 0 &&
      !(inTableRow && alt.startsWith(CELL_BREAK, index))
    ) {
      out += "\\";
    }
    out += char;
    backslashes = char === "\\" ? backslashes + 1 : 0;
  }
  return out;
}

/**
 * Image jointe d'un export .md ou .org écrite dans un dossier à côté du
 * fichier (issue 832) : le texte porte un repère, que le plugin d'export
 * remplace par un lien vers le fichier écrit, ou par `fallback` (le rendu
 * sans image) si la pièce jointe est illisible. En .md, `fallback` (texte
 * alternatif échappé) sert aussi de texte au lien. Le plugin dérive lui-même le
 * dossier du chemin autorisé : l'interface ne donne que l'identifiant.
 */
export type ExportImageSlot = { attachmentId: string; fallback: string };

// Caractères à usage privé, distincts des jetons de `protectMarkdownImages`.
export const IMAGE_SLOT_OPEN = "\uE002";
export const IMAGE_SLOT_CLOSE = "\uE003";
const IMAGE_SLOT_MARKS = /[\uE002\uE003]/g;

export class ExportImageSlots {
  readonly slots: ExportImageSlot[] = [];

  take(slot: ExportImageSlot): string {
    this.slots.push(slot);
    return `${IMAGE_SLOT_OPEN}${this.slots.length - 1}${IMAGE_SLOT_CLOSE}`;
  }
}

// Identifiant d'une image jointe (`attachment://<id>`, encodé comme une
// adresse), ou null.
function attachmentIdOf(image: MarkdownImage): string | null {
  const match = /^attachment:\/\/(.+)$/i.exec(
    imageDestination(image.rawDestination),
  );
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

// Texte alternatif d'une image jointe en .md (issue 807). Hors de la syntaxe
// d'image, json2md ne l'a échappé que pour le milieu d'une ligne : une marque
// qui ouvre la ligne (« # Annexe », « 1. Plan ») ferait un titre ou une liste.
// Elle est échappée, comme le fait le sérialiseur de l'éditeur en début de
// ligne, sur la première ligne si elle ouvre la ligne et sur chaque ligne
// suivante (json2md recopie les sauts de ligne d'un `<img alt>` collé). Un
// chevron ouvrant ferait du HTML où qu'il soit : il est échappé partout, sauf
// s'il l'est déjà ou s'il ouvre le saut de ligne d'une cellule de tableau.
function markdownAlt(
  image: MarkdownImage,
  opensLine: boolean,
  inTableRow: boolean,
): string {
  return escapeAngles(image.rawAlt, inTableRow)
    .split("\n")
    .map((line, index) =>
      index > 0 || opensLine ? openMarkdownLine(line) : line,
    )
    .join("\n");
}

/**
 * Markdown de l'export .md : une image jointe y devient son texte
 * alternatif, encore échappé (du Markdown), ou rien. Le reste, images
 * distantes comprises, est rendu tel qu'écrit.
 */
export function markdownToExportMarkdown(
  content: string,
  slots?: ExportImageSlots,
): string {
  // Avec un dossier d'images, une image jointe sans texte alternatif garde sa
  // ligne : elle y devient un lien.
  const source = slots
    ? content.replace(IMAGE_SLOT_MARKS, "")
    : dropBareAttachmentLines(content);
  let out = "";
  let last = 0;
  // Début de la ligne courante de `out`, suivi pas à pas : le rechercher à
  // chaque image prendrait un temps quadratique sur une longue ligne.
  let lineStart = 0;
  const append = (text: string) => {
    const newline = text.lastIndexOf("\n");
    if (newline >= 0) lineStart = out.length + newline + 1;
    out += text;
  };
  // Bloc de lignes de la dernière image, gardé d'une image à l'autre : le
  // recalculer pour chaque image d'un grand tableau serait quadratique.
  let block: LineBlock = { start: 0, end: 0, isTable: false };
  for (const image of scanMarkdown(source).images) {
    if (!isAttachment(image)) continue;
    append(source.slice(last, image.start));
    const imageLine = source.lastIndexOf("\n", image.start - 1) + 1;
    if (imageLine < block.start || imageLine >= block.end) {
      block = tableBlockAt(source, imageLine);
    }
    // Une cellule ne contient pas de saut de ligne (escapeTableCell le
    // change en « <br> ») : une image qui en porte n'est pas dans un tableau.
    const inTableRow =
      block.isTable && !source.slice(image.start, image.end).includes("\n");
    const fallback = markdownAlt(
      image,
      opensMarkdownLine(out, lineStart),
      inTableRow,
    );
    const attachmentId = slots ? attachmentIdOf(image) : null;
    append(
      slots && attachmentId ? slots.take({ attachmentId, fallback }) : fallback,
    );
    last = image.end;
  }
  return out + source.slice(last);
}

// Image en texte : son texte alternatif seul (issue 807). Sans texte
// alternatif, son adresse web, lisible comme celle d'un lien ; rien pour une
// pièce jointe (`attachment://`) ou une image `data:`, illisibles hors de
// Syntheo. Le rendu est remis après les règles de titres, puces et numéros,
// qui ne le rognent donc pas en début de ligne.
function textImage(image: MarkdownImage): string {
  const alt = unescapeMarkdown(image.rawAlt);
  if (alt) return alt;
  const destination = imageDestination(image.rawDestination);
  return /^https?:\/\//i.test(destination) ? destination : "";
}

// Puce ou numéro en début de ligne, précédé de blancs qui peuvent couvrir des
// lignes vides (lecture des anciennes règles `^\s*[-*+]\s+` et
// `^\s*\d+\.\s+`). Les blancs sont consommés même sans puce, sinon chaque
// ligne vide d'une longue suite les relisait jusqu'au bout : temps quadratique.
const LINE_BULLET = /^\s*([-*+]\s+)?/gm;
const LINE_NUMBER = /^\s*(\d+\.\s+)?/gm;

export function markdownToText(content: string): string {
  // L'image passe avant les liens, sinon le `!` et le titre restent. Les
  // caractères échappés sont rendus sans barre oblique, après toutes les
  // règles : aucune ne les lit (`\# Titre`, `\*x\*`).
  const { text, restore } = protectMarkdownImages(content, textImage, {
    escapes: true,
  });
  return restore(
    replaceMarkdownLinks(
      text.replace(/^#{1,6}\s+/gm, ""),
      (label, destination) => `${label} (${destination})`,
    )
      .replace(LINE_BULLET, (match, bullet?: string) => (bullet ? "• " : match))
      .replace(LINE_NUMBER, (match, number?: string) => (number ? "" : match))
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/\*(.*?)\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .replace(/_(.*?)_/g, "$1")
      .replace(/`([^`]+)`/g, "$1"),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Une description Org ne peut pas contenir de crochets.
function orgAlt(image: MarkdownImage): string {
  return unescapeMarkdown(image.rawAlt).replace(/\[/g, "(").replace(/\]/g, ")");
}

// Marque Org de début de ligne : titre (`*`), commentaire ou mot-clé (`#`),
// liste (`-`, `+`, numéro), tableau (`|`), texte à chasse fixe ou tiroir
// (`:`).
const ORG_LINE_MARK = /^([ \t]*)([*#|:+-]|\d+[.)])/;
// Caractère d'échappement documenté par Org (« Escape Character ») : une
// espace sans largeur devant la marque la rend au texte, sans rien afficher.
const ZERO_WIDTH_SPACE = "\u200B";

// Image en Org : lien vers sa destination, avec le texte alternatif pour
// description. Sans destination, pour une image `data:` (illisible dans un
// fichier texte) ou jointe, le texte alternatif seul. Le lien est remis après
// les règles de gras, qui ne touchent donc pas à l'adresse
// (`plan__v2__final.png`). Ce texte seul voit neutralisée la marque de début
// de ligne de sa première ligne, si elle ouvre la ligne, et de chaque ligne
// suivante.
function orgImage(image: MarkdownImage, opensLine: boolean): string {
  const alt = orgAlt(image);
  const destination = imageDestination(image.rawDestination);
  if (!destination || /^data:/i.test(destination) || isAttachment(image)) {
    return alt
      .split("\n")
      .map((line, index) =>
        index > 0 || opensLine
          ? line.replace(ORG_LINE_MARK, `$1${ZERO_WIDTH_SPACE}$2`)
          : line,
      )
      .join("\n");
  }
  return alt ? `[[${destination}][${alt}]]` : `[[${destination}]]`;
}

// Seuls des blancs précèdent `index` sur sa ligne, depuis son début ou
// depuis `openAt`, fin d'une image rendue vide qui ouvrait la ligne (-1 si
// aucune).
function opensOrgLine(text: string, index: number, openAt: number): boolean {
  let at = index;
  while (at > 0 && (text[at - 1] === " " || text[at - 1] === "\t")) at--;
  return at === 0 || text[at - 1] === "\n" || at === openAt;
}

export function markdownToOrg(
  content: string,
  slots?: ExportImageSlots,
): string {
  // Images et code lus avant la règle des titres, dont les blancs peuvent
  // avaler une fin de ligne (« #\n``` » perdait la clôture d'un bloc).
  const source = slots
    ? content.replace(IMAGE_SLOT_MARKS, "")
    : dropBareAttachmentLines(content);
  // Une image jointe qui ouvre une ligne y pose son texte alternatif (issue
  // 807) : sa marque de début de ligne (« # Annexe », « * Résultats ») est
  // neutralisée. Une image rendue vide laisse la ligne ouverte à la suivante.
  let openAt = -1;
  const { text, restore } = protectMarkdownImages(source, (image) => {
    const opensLine = opensOrgLine(source, image.start, openAt);
    const rendered = orgImage(image, opensLine);
    openAt = opensLine && rendered === "" ? image.end : -1;
    const attachmentId = slots ? attachmentIdOf(image) : null;
    return slots && attachmentId
      ? slots.take({ attachmentId, fallback: rendered })
      : rendered;
  });
  // Une image dans un lien n'y laisse que son texte alternatif : un lien Org
  // ne peut pas en contenir un autre.
  const link = (label: string, destination: string) => {
    const description = restore(label, orgAlt);
    return description
      ? `[[${destination}][${description}]]`
      : `[[${destination}]]`;
  };
  const headed = text.replace(/^(#{1,6})\s+/gm, (_match, hashes: string) => {
    return `${"*".repeat(hashes.length)} `;
  });
  return restore(
    replaceMarkdownLinks(headed, link)
      .replace(/\*\*(.*?)\*\*/g, "*$1*")
      .replace(/__(.*?)__/g, "*$1*")
      .replace(/`([^`]+)`/g, "~$1~"),
  ).trim();
}
