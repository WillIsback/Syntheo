// Garde de la prépasse des repères d'image (issue 804). La lecture ligne à
// ligne de `summary-image-isolate` imite markdown-it sans l'être : sur des
// formes rares (citations, listes et tabulations mêlées), elle perdait une
// image que la prépasse d'avant la reprise posait, ou changeait du code en
// texte et l'inverse. La sortie est donc vérifiée sur le rendu de
// `md2json` ; en cas d'écart, la prépasse d'avant la reprise est rendue
// telle quelle (ligne vide autour du repère, pas de réindentation).

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

// Le repère tel qu'envoyé (« [Image 2] »), tolérant la casse, les blancs et
// les crochets échappés par le modèle (« \[Image 2\] »). Tout numéro est
// lu : un rang hors bornes passe par le retrait du repère inutilisable.
const MARKER_TEXT = /^\[\s*image(?:\s+(\d+))?\s*\]$/i;

export function isCode(node: JSONContent): boolean {
  return (
    node.type === "codeBlock" ||
    (node.marks ?? []).some((mark) => mark.type === "code")
  );
}

/** Rang du repère (null sans numéro) si le paragraphe n'est qu'un repère. */
export function markerRank(node: JSONContent): number | null | undefined {
  if (node.type !== "paragraph" || !node.content?.length) return undefined;
  let text = "";
  for (const child of node.content) {
    if (child.type !== "text" || typeof child.text !== "string") {
      return undefined;
    }
    if (isCode(child)) return undefined;
    text += child.text;
  }
  const match = MARKER_TEXT.exec(text.trim());
  if (!match) return undefined;
  return match[1] === undefined ? null : Number(match[1]);
}

// Prépasse d'avant la reprise (lot 0b0f6c6d), recopiée telle quelle : ses
// motifs ne lisent que des espaces.
const LOT_MARKER_LINE = /^ *\\?\[\s*image(?:\s+\d+)?\s*\\?\]\s*$/i;
const LOT_FENCE = /^( *)(`{3,}|~{3,})([\s\S]*)$/;
const LOT_LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
const LOT_THEMATIC_BREAK = /^ {0,3}([-*_])(?: *\1){2,} *$/;

function lotSplitQuotePrefix(line: string): {
  prefix: string;
  rest: string;
  depth: number;
} {
  let end = 0;
  let depth = 0;
  for (;;) {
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

/** Prépasse du lot : ligne vide autour du repère, jamais de réindentation. */
export function isolateLikeLot(markdown: string): string {
  const out: string[] = [];
  let fence: {
    char: string;
    length: number;
    depth: number;
    column: number;
  } | null = null;
  let items: number[] = [];
  let depth = 0;
  let previousBlank = true;
  let separatorAfter: string | null = null;

  const isBlank = (line: string) =>
    lotSplitQuotePrefix(line).rest.trim() === "";

  for (const line of markdown.split("\n")) {
    const { prefix, rest, depth: lineDepth } = lotSplitQuotePrefix(line);
    const blank = rest.trim() === "";
    if (separatorAfter !== null && !blank) out.push(separatorAfter);
    separatorAfter = null;

    if (lineDepth !== depth) {
      items = [];
      depth = lineDepth;
      if (fence && lineDepth < fence.depth) fence = null;
    }
    if (blank) {
      previousBlank = true;
      out.push(line);
      continue;
    }

    const indent = rest.length - rest.trimStart().length;
    const thematicBreak = LOT_THEMATIC_BREAK.test(rest);
    const listItem = thematicBreak ? null : LOT_LIST_ITEM.exec(rest);
    if (thematicBreak && indent <= 3) items.length = 0;
    if (previousBlank || listItem) {
      while (items.length > 0 && items[items.length - 1] > indent) {
        items.pop();
      }
    }
    previousBlank = false;
    const column = items.length > 0 ? items[items.length - 1] : 0;
    const notCode = indent - column <= 3;

    const fenceMatch = LOT_FENCE.exec(rest);
    if (fence) {
      if (
        fenceMatch &&
        indent - fence.column <= 3 &&
        fenceMatch[2][0] === fence.char &&
        fenceMatch[2].length >= fence.length &&
        fenceMatch[3].trim() === ""
      ) {
        fence = null;
      }
      out.push(line);
      continue;
    }
    if (
      fenceMatch &&
      notCode &&
      !(fenceMatch[2][0] === "`" && fenceMatch[3].includes("`"))
    ) {
      fence = {
        char: fenceMatch[2][0],
        length: fenceMatch[2].length,
        depth: lineDepth,
        column,
      };
      out.push(line);
      continue;
    }

    if (listItem && notCode) {
      const spaces = listItem[3].length;
      items.push(
        indent + listItem[2].length + (spaces >= 1 && spaces <= 4 ? spaces : 1),
      );
    } else if (notCode && LOT_MARKER_LINE.test(rest)) {
      const separator = prefix.trimEnd();
      if (out.length > 0 && !isBlank(out[out.length - 1])) {
        out.push(separator);
      }
      separatorAfter = separator;
    }
    out.push(line);
  }

  return out.join("\n");
}

/**
 * Rangs des repères posés, lignes de code non vides du document, retrait
 * compris : un retrait changé dans un bloc de code est un écart.
 */
function readDocument(markdown: string): {
  ranks: Set<number>;
  code: Map<string, number>;
} {
  const ranks = new Set<number>();
  const code = new Map<string, number>();
  const addCode = (text: string) => {
    for (const line of text.split("\n")) {
      if (line.trim() !== "") code.set(line, (code.get(line) ?? 0) + 1);
    }
  };
  const walk = (node: JSONContent) => {
    const rank = markerRank(node);
    if (typeof rank === "number") ranks.add(rank);
    if (node.type === "codeBlock") {
      addCode((node.content ?? []).map((child) => child.text ?? "").join(""));
      return;
    }
    if (node.type === "text" && isCode(node)) addCode(node.text ?? "");
    for (const child of node.content ?? []) walk(child);
  };
  walk(md2json(markdown));
  return { ranks, code };
}

/**
 * Garde la sortie `isolated` de la prépasse si son rendu pose au moins les
 * repères que posait la prépasse du lot, garde comme code toute ligne de
 * code du lot et du texte d'origine, et ne fait du code d'aucune ligne qui
 * n'en était ni dans l'un ni dans l'autre. Sinon, rend la sortie du lot.
 */
export function keepOrFallBack(markdown: string, isolated: string): string {
  const lotOutput = isolateLikeLot(markdown);
  if (isolated === lotOutput) return isolated;
  const raw = readDocument(markdown);
  const lot = readDocument(lotOutput);
  const own = readDocument(isolated);
  for (const rank of lot.ranks) if (!own.ranks.has(rank)) return lotOutput;
  for (const [line, count] of lot.code) {
    if ((own.code.get(line) ?? 0) < Math.min(count, raw.code.get(line) ?? 0)) {
      return lotOutput;
    }
  }
  for (const [line, count] of own.code) {
    if (count > Math.max(lot.code.get(line) ?? 0, raw.code.get(line) ?? 0)) {
      return lotOutput;
    }
  }
  return isolated;
}
