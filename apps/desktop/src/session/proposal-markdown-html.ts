import {
  altAsText,
  markdownSegments,
  replaceMarkdownImages,
} from "~/session/proposal-markdown-scan";

// HTML écrit dans le Markdown d'une proposition (issue 800). La relecture
// lit le HTML (remark puis rehype-raw) : un commentaire est invisible, et le
// Markdown d'un bloc HTML s'affiche comme du texte brut. md2json ne lit pas le
// HTML (markdown-it, html:false) : il y trouverait une image et l'écrirait.
// Les images de ces régions sont donc réduites à leur texte alternatif, des
// deux côtés le même Markdown, sans image.
//
// Lecture large plutôt qu'exacte : une région prise pour du HTML à tort perd
// ses images dans la relecture comme à l'application (aucun écart), alors
// qu'une région HTML manquée ferait écrire une image que la relecture cache.

// Préfixe de conteneur (citation, élément de liste) avant un bloc HTML.
const CONTAINER = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*/;

// Débuts de bloc HTML de CommonMark (types 1 à 5) et leur marque de fin,
// cherchée sur la ligne de début comme sur les suivantes.
type LineEnd = (line: string) => boolean;
const MARKED_BLOCKS: Array<{ start: RegExp; end: LineEnd }> = [
  {
    start: /^<(?:script|pre|style|textarea)(?:[\s>]|$)/i,
    end: (line) => /<\/(?:script|pre|style|textarea)>/i.test(line),
  },
  // Type 2 : CommonMark (et micromark, que suit la relecture) ne ferme un
  // bloc de commentaire qu'à une ligne qui contient « --> ». « --!> », qui
  // ferme un commentaire pour un navigateur, ne ferme pas le bloc : le
  // texte qui suit reste du HTML montré en texte, et ses images doivent être
  // réduites. Fin cherchée comme simple sous-chaîne, pas comme filtre de
  // balise.
  { start: /^<!--/, end: (line) => line.includes("-->") },
  { start: /^<\?/, end: (line) => line.includes("?>") },
  { start: /^<![A-Za-z]/, end: (line) => line.includes(">") },
  { start: /^<!\[CDATA\[/, end: (line) => line.includes("]]>") },
];

// Type 6 : balise de bloc connue, jusqu'à la ligne vide suivante.
const BLOCK_TAG =
  /^<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)/i;

// Type 7 : balise complète seule sur sa ligne, qui n'interrompt pas un
// paragraphe ; jusqu'à la ligne vide suivante.
const LONE_TAG = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*\r?\n?$/;

const BLANK = /^[ \t>]*\r?\n?$/;

function withoutImages(text: string): string {
  return replaceMarkdownImages(text, (match) => altAsText(match[1] ?? ""));
}

// Blocs HTML d'un texte sans bloc de code délimité, ligne à ligne. Un bloc
// est réduit en entier, une image écrite sur deux lignes comprise.
function reduceHtmlBlocks(text: string): string {
  let end: LineEnd | "blank" | null = null;
  let previousBlank = true;
  let result = "";
  let block = "";
  const close = () => {
    result += withoutImages(block);
    block = "";
    end = null;
  };
  for (const line of text.split(/(?<=\n)/)) {
    const blank = BLANK.test(line);
    if (end === "blank" && blank) close();
    if (end === null && !blank) {
      const content = line.replace(CONTAINER, "");
      const marked = MARKED_BLOCKS.find((item) => item.start.test(content));
      if (marked) end = marked.end;
      else if (
        BLOCK_TAG.test(content) ||
        (previousBlank && LONE_TAG.test(content))
      ) {
        end = "blank";
      }
    }
    previousBlank = blank;
    if (end === null) {
      result += line;
      continue;
    }
    block += line;
    if (end !== "blank" && end(line)) close();
  }
  close();
  return result;
}

// Commentaires dans un paragraphe (`texte <!-- … --> suite`), hors code en
// ligne. Un commentaire non fermé court jusqu'à la fin du texte.
function reduceInlineComments(text: string): string {
  const codeRanges: Array<[number, number]> = [];
  let offset = 0;
  for (const segment of markdownSegments(text)) {
    if (segment.code) codeRanges.push([offset, offset + segment.text.length]);
    offset += segment.text.length;
  }
  let cursor = 0;
  const inCode = (index: number) => {
    while (cursor < codeRanges.length && codeRanges[cursor][1] <= index) {
      cursor += 1;
    }
    return cursor < codeRanges.length && codeRanges[cursor][0] <= index;
  };
  let result = "";
  let position = 0;
  for (let start = text.indexOf("<!--"); start >= 0;) {
    if (inCode(start)) {
      start = text.indexOf("<!--", start + 4);
      continue;
    }
    const close = text.indexOf("-->", start + 4);
    const end = close < 0 ? text.length : close + 3;
    result +=
      text.slice(position, start) + withoutImages(text.slice(start, end));
    position = end;
    start = text.indexOf("<!--", end);
  }
  return result + text.slice(position);
}

/**
 * Markdown dont les images écrites dans un commentaire HTML ou un bloc HTML
 * sont réduites à leur texte alternatif. Les blocs de code délimités restent
 * tels quels ; dans un bloc HTML, un accent grave n'ouvre pas de code (c'est
 * du HTML), comme en CommonMark.
 */
export function reduceHtmlRegionImages(markdown: string): string {
  if (!markdown.includes("<")) return markdown;
  let result = "";
  let chunk = "";
  const flush = () => {
    result += reduceInlineComments(reduceHtmlBlocks(chunk));
    chunk = "";
  };
  for (const segment of markdownSegments(markdown)) {
    if (segment.fenced) {
      flush();
      result += segment.text;
    } else {
      chunk += segment.text;
    }
  }
  flush();
  return result;
}
