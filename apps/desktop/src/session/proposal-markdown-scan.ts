// Lecture du Markdown d'une proposition (issue 800) : motifs d'image,
// découpage du code, texte alternatif écrit comme du texte, et réduction des
// formes d'image que le rapprochement ne lit pas (balise HTML, référence).
// Séparé de proposal-attachment-images.ts pour garder chaque module court.

// `![alt](destination "titre")`. La destination est capturée à part, et un
// titre seul (`![alt]( "char-editor-width=60")`) n'est pas pris pour elle.
// Aucune borne de longueur : une vraie image `data:` dépasse plusieurs
// kilo-octets, et une image que le motif ne lirait pas échapperait à la
// réduction alors que md2json (markdown-it, sans borne) la garderait
// (issue 800). Linéaire sur un Markdown d'agent sans limite de taille :
// jamais de saut de ligne dans le texte alternatif ni dans la destination,
// des alternatives qui commencent par des caractères distincts (une
// répétition n'a qu'une façon de lire un caractère), des espaces qui ne se
// recouvrent pas (chaque branche après « ]( » commence par un caractère
// distinct), et une destination sans parenthèse ni espace, qui s'arrête donc
// avant le titre ou la parenthèse fermante. Le texte alternatif admet un
// niveau de crochets appariés, comme markdown-it : une tentative s'arrête au
// deuxième crochet ouvrant non apparié, un caractère n'est lu que par deux
// tentatives au plus. Un « ! » précédé d'un nombre impair de barres obliques
// est échappé : ce n'est pas une image.
const ESCAPE = String.raw`\\[^\n]`;
const SPACES = String.raw`[ \t]*(?:\n[ \t]*)?`;
const SEPARATOR = String.raw`(?:[ \t]+(?:\n[ \t]*)?|\n[ \t]*)`;
const ALT = String.raw`((?:${ESCAPE}|\[(?:${ESCAPE}|[^\\[\]\n])*\]|[^\\[\]\n])*)`;
const DESTINATION = String.raw`(<(?:${ESCAPE}|[^\\<>\n])*>|(?:${ESCAPE}|[^\s()"'\\<])(?:${ESCAPE}|[^\s()\\])*)`;
const TITLE = String.raw`(?:"(?:${ESCAPE}|[^\\"\n])*"|'(?:${ESCAPE}|[^\\'\n])*')`;
const IMAGE_SOURCE = String.raw`(?<=(?:^|[^\\])(?:\\\\)*)!\[${ALT}\]\(${SPACES}(?:${DESTINATION}(${SEPARATOR}${TITLE})?${SPACES}|(${TITLE})${SPACES})?\)`;

export const MARKDOWN_IMAGE = new RegExp(IMAGE_SOURCE, "g");

// Même motif, ancré à une position (découpage du code en ligne).
const IMAGE_AT = new RegExp(IMAGE_SOURCE, "y");

export type ImageMatch = {
  rawAlt: string;
  destination: string | undefined;
  /** Titre précédé de ses espaces, ou chaîne vide. */
  title: string;
};

export function imageMatch(groups: Array<string | undefined>): ImageMatch {
  const [rawAlt = "", destination, titleAfterDestination, titleAlone] = groups;
  return {
    rawAlt,
    destination,
    title: titleAfterDestination ?? (titleAlone ? ` ${titleAlone}` : ""),
  };
}

export function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

// Ouverture ou fermeture d'un bloc de code délimité (``` ou ~~~), quelle que
// soit son indentation (bloc dans une liste ou une citation).
const FENCE = /^[ \t>]*(`{3,}|~{3,})/;

export type MarkdownSegment = {
  text: string;
  code: boolean;
  /** Bloc de code délimité (``` ou ~~~), par opposition au code en ligne. */
  fenced?: boolean;
};

// Index des suites d'accents graves d'un texte, construit en un passage :
// début de chaque suite maximale, rangé par longueur, et début de chaque ligne
// vide. Les recherches avancent toujours (positions croissantes) : un curseur
// par liste suffit, et le découpage reste linéaire même sur des milliers
// d'accents sans fermeture (issue 800).
function backtickIndex(text: string) {
  const runs = new Map<number, number[]>();
  for (let index = text.indexOf("`"); index >= 0;) {
    let end = index;
    while (text[end] === "`") end += 1;
    const list = runs.get(end - index);
    if (list) list.push(index);
    else runs.set(end - index, [index]);
    index = text.indexOf("`", end);
  }
  const blanks = Array.from(text.matchAll(/\n[ \t]*\n/g), (m) => m.index);
  const cursors = new Map<number, number>();
  let blankCursor = 0;
  return {
    /** Début de la première suite de `length` accents à partir de `from`. */
    closing(length: number, from: number): number | null {
      const list = runs.get(length) ?? [];
      let cursor = cursors.get(length) ?? 0;
      while (cursor < list.length && list[cursor] < from) cursor += 1;
      cursors.set(length, cursor);
      return cursor < list.length ? list[cursor] : null;
    },
    /** Début de la première ligne vide à partir de `from`. */
    paragraphEnd(from: number): number {
      while (blankCursor < blanks.length && blanks[blankCursor] < from) {
        blankCursor += 1;
      }
      return blankCursor < blanks.length ? blanks[blankCursor] : text.length;
    },
  };
}

// Découpe hors d'un bloc délimité : les portions de code en ligne (même
// nombre d'accents graves à l'ouverture et à la fermeture, sans traverser une
// ligne vide) sont du code. Une suite d'accents sans fermeture reste du texte.
function splitInlineCode(text: string, segments: MarkdownSegment[]): void {
  const push = (part: string, code: boolean) => {
    if (part) segments.push({ text: part, code });
  };
  const backticks = backtickIndex(text);
  let start = 0;
  let index = 0;
  while (index < text.length) {
    // Une image entière reste de la prose, même si son texte alternatif
    // contient du code en ligne (« ![a `b` c]() ») : md2json la lit comme
    // une image.
    if (text.startsWith("![", index)) {
      IMAGE_AT.lastIndex = index;
      const image = IMAGE_AT.exec(text);
      if (image) {
        index += image[0].length;
        continue;
      }
    }
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    // Accent grave échappé (« \` ») : texte, il n'ouvre pas de code.
    let backslashes = 0;
    while (text[index - 1 - backslashes] === "\\") backslashes += 1;
    if (backslashes % 2 === 1) {
      index += 1;
      continue;
    }
    let end = index;
    while (text[end] === "`") end += 1;
    const length = end - index;
    const close = backticks.closing(length, end);
    if (close === null || close >= backticks.paragraphEnd(end)) {
      index = end;
      continue;
    }
    push(text.slice(start, index), false);
    push(text.slice(index, close + length), true);
    start = close + length;
    index = start;
  }
  push(text.slice(start), false);
}

// Segments du Markdown : le code (blocs délimités, code en ligne) est rendu
// tel quel par md2json, une image qui s'y écrit n'est donc pas une image
// (issue 800). Un bloc non fermé court jusqu'à la fin, comme en CommonMark.
export function markdownSegments(markdown: string): MarkdownSegment[] {
  const segments: MarkdownSegment[] = [];
  const lines = markdown.split(/(?<=\n)/);
  let prose = "";
  let fence: { char: string; length: number } | null = null;
  let code = "";
  for (const line of lines) {
    const marker = FENCE.exec(line)?.[1];
    if (fence) {
      code += line;
      if (
        marker &&
        marker[0] === fence.char &&
        marker.length >= fence.length &&
        line.slice(line.indexOf(marker) + marker.length).trim() === ""
      ) {
        segments.push({ text: code, code: true, fenced: true });
        code = "";
        fence = null;
      }
      continue;
    }
    if (
      marker &&
      !(
        marker[0] === "`" &&
        line.slice(line.indexOf(marker) + marker.length).includes("`")
      )
    ) {
      splitInlineCode(prose, segments);
      prose = "";
      fence = { char: marker[0], length: marker.length };
      code = line;
      continue;
    }
    prose += line;
  }
  splitInlineCode(prose, segments);
  if (code) segments.push({ text: code, code: true, fenced: true });
  return segments;
}

// Lien ou image écrit dans un texte alternatif : seul son texte reste, comme
// le texte alternatif que markdown-it en tire. Borné et sans recouvrement.
const NESTED_LINK =
  /!?\[((?:\\[^\n]|[^\\[\]\n]){0,1000})\]\([^()\n]{0,2048}\)/g;

// Texte alternatif écrit comme du texte : toute ponctuation ASCII échappée,
// pour que ni lien, ni image, ni titre, ni liste ne naisse de son contenu.
export function altAsText(rawAlt: string): string {
  return unescapeMarkdown(rawAlt.replace(NESTED_LINK, "$1"))
    .trim()
    .replace(/[!-/:-@[-`{-~]/g, "\\$&");
}

// Balise `<img …>` écrite dans la prose : md2json la lit comme du texte
// (`scrubRawImages` n'en garde que le texte alternatif jusqu'à 4096
// caractères, au-delà la balise reste du texte), alors que la relecture
// (rehype-raw) l'afficherait comme une image (issue 800). Sans borne ici :
// une balise avec une adresse `data:` est longue. Linéaire : la balise
// s'arrête au premier chevron, et une tentative ne traverse jamais le « < »
// de la suivante.
const RAW_HTML_IMAGE = /<img\b[^<>]*>/gi;
const HTML_ALT = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

/** Balises `<img>` d'un texte hors code réduites à leur texte alternatif. */
export function reduceRawHtmlImages(text: string): string {
  return text.replace(RAW_HTML_IMAGE, (tag) => {
    const match = HTML_ALT.exec(tag);
    return altAsText(match?.[1] ?? match?.[2] ?? "");
  });
}

// Image en référence : `![alt][étiquette]`, `![alt][]` ou `![alt]` seul,
// non suivi d'une parenthèse ni d'un crochet (la forme en ligne est lue par
// MARKDOWN_IMAGE). Même texte alternatif borné que la forme en ligne.
const LABEL = String.raw`(?:${ESCAPE}|[^\\[\]\n]){0,999}`;
const REFERENCE_IMAGE = new RegExp(
  String.raw`(?<=(?:^|[^\\])(?:\\\\)*)!\[${ALT}\](?:\[(${LABEL})\]|(?![(\[]))`,
  "g",
);

// Début d'une définition de référence (`[étiquette]: adresse`), y compris
// dans une citation ou un élément de liste. Lecture large : une définition
// mal formée compte aussi, la réduction reste la même des deux côtés.
const DEFINITION = new RegExp(
  String.raw`^[ \t>]{0,64}(?:(?:[-*+]|\d{1,9}[.)])[ \t]{1,8})?\[(${LABEL})\]:`,
  "gm",
);

// Étiquette normalisée comme markdown-it (`normalizeReference`).
function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase();
}

/** Étiquettes définies dans les segments hors code. */
export function definedLabels(segments: MarkdownSegment[]): Set<string> {
  const labels = new Set<string>();
  for (const segment of segments) {
    if (segment.code) continue;
    for (const match of segment.text.matchAll(DEFINITION)) {
      labels.add(normalizeLabel(match[1]));
    }
  }
  return labels;
}

/**
 * Images en référence d'un texte hors code réduites à leur texte alternatif
 * quand leur étiquette est définie. md2json résout la référence puis filtre
 * l'adresse, la relecture la résout parmi toutes les pièces jointes (PDF
 * compris) : réduites ici, les deux côtés montrent le même texte. Une
 * référence sans définition reste du texte, telle quelle des deux côtés.
 */
export function reduceReferenceImages(
  text: string,
  labels: ReadonlySet<string>,
): string {
  if (labels.size === 0) return text;
  return text.replace(
    REFERENCE_IMAGE,
    (token, rawAlt: string, label: string | undefined) =>
      labels.has(normalizeLabel(label || rawAlt)) ? altAsText(rawAlt) : token,
  );
}
