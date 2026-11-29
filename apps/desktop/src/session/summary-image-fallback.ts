// Garde de la prépasse des repères d'image (issue 804). La lecture ligne à
// ligne de `summary-image-isolate` imite markdown-it sans l'être : sur des
// formes rares (citations, listes et tabulations mêlées), elle perdait une
// image qu'une prépasse précédente posait, ou changeait du code en texte et
// l'inverse. La sortie est donc vérifiée sur le rendu de `md2json` contre
// deux références, la prépasse de la base du lot et celle d'avant la
// reprise ; en cas d'écart, la sortie d'une référence est rendue telle
// quelle.

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import { isolateLikeBase } from "./summary-image-base-isolate";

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

type Reading = {
  // Rang → nombre de paragraphes repères de ce rang.
  ranks: Map<number, number>;
  // Ligne de code non vide, retrait compris → nombre d'occurrences.
  code: Map<string, number>;
  // Même compte, retrait de tête retiré.
  trimmedCode: Map<string, number>;
  // Ligne sans retrait → lignes de code lues, retrait compris.
  variants: Map<string, Set<string>>;
};

/**
 * Lecture du rendu, avec les options de la synthèse (`stripRemoteImages`) :
 * une image refusée laisse son texte dans la phrase et change ce qui est un
 * repère. `md2json` attrape ses propres exceptions (il rend alors le texte
 * dans un paragraphe) et l'arbre parcouru est borné par la profondeur
 * d'imbrication de markdown-it : la lecture ne lève pas.
 */
function readDocument(markdown: string): Reading {
  const ranks = new Map<number, number>();
  const code = new Map<string, number>();
  const trimmedCode = new Map<string, number>();
  const variants = new Map<string, Set<string>>();
  const addCode = (text: string) => {
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      code.set(line, (code.get(line) ?? 0) + 1);
      const trimmed = line.trimStart();
      trimmedCode.set(trimmed, (trimmedCode.get(trimmed) ?? 0) + 1);
      const seen = variants.get(trimmed);
      if (seen) seen.add(line);
      else variants.set(trimmed, new Set([line]));
    }
  };
  const walk = (node: JSONContent) => {
    const rank = markerRank(node);
    if (typeof rank === "number") ranks.set(rank, (ranks.get(rank) ?? 0) + 1);
    if (node.type === "codeBlock") {
      addCode((node.content ?? []).map((child) => child.text ?? "").join(""));
      return;
    }
    if (node.type === "text" && isCode(node)) addCode(node.text ?? "");
    for (const child of node.content ?? []) walk(child);
  };
  walk(md2json(markdown, { stripRemoteImages: true }));
  return { ranks, code, trimmedCode, variants };
}

// Ligne de code qui n'est qu'un repère numéroté, crochets échappés compris.
const MARKER_CODE = /^\\?\[\s*image\s+(\d+)\s*\\?\]$/i;

/**
 * Rang → citations que la référence pose en faisant du texte d'une ligne de
 * code du texte d'origine (« ··2. > », puis un repère à quatre colonnes) :
 * c'est un écart de la référence, la sortie gardée n'a pas à le reproduire.
 * Lignes comparées sans le retrait : une ligne que la référence garde en
 * code, seulement déplacée, n'est pas tirée du code.
 */
function markersFromCode(ref: Reading, raw: Reading): Map<number, number> {
  const found = new Map<number, number>();
  for (const [line, times] of raw.trimmedCode) {
    const match = MARKER_CODE.exec(line.trim());
    const lost = times - (ref.trimmedCode.get(line) ?? 0);
    if (!match || lost <= 0) continue;
    const rank = Number(match[1]);
    found.set(rank, (found.get(rank) ?? 0) + lost);
  }
  return found;
}

/**
 * La sortie lue `own` rend au moins aussi bien que la référence `ref`,
 * pour le texte d'origine lu `raw` :
 * - A : chaque rang posé par la référence l'est au moins autant de fois,
 *   hors citations qu'elle tire d'une ligne de code ; avec `distinctRanks`,
 *   au moins une fois (une seconde citation ne pose pas d'image de plus) ;
 * - B : chaque ligne de code de la référence qui l'était dans le texte
 *   d'origine, à son retrait près, le reste, avec le retrait de la référence
 *   ou celui du texte d'origine (un autre retrait dans un bloc de code est
 *   un écart) ;
 * - C : aucune ligne n'est du code plus souvent que dans la référence ou
 *   dans le texte d'origine. Le retrait n'est pas compté : une ligne que la
 *   référence fait passer de texte à code avec un autre retrait est le même
 *   passage, pas un écart de plus.
 */
function notWorse(
  own: Reading,
  ref: Reading,
  raw: Reading,
  distinctRanks: boolean,
): boolean {
  const fromCode = markersFromCode(ref, raw);
  for (const [rank, times] of ref.ranks) {
    const due = times - (fromCode.get(rank) ?? 0);
    if ((own.ranks.get(rank) ?? 0) < (distinctRanks ? Math.min(due, 1) : due)) {
      return false;
    }
  }
  for (const [line, times] of ref.code) {
    const trimmed = line.trimStart();
    const inRaw = raw.trimmedCode.get(trimmed) ?? 0;
    if (inRaw === 0) continue;
    const kept = new Set(raw.variants.get(trimmed)).add(line);
    let have = 0;
    for (const variant of kept) have += own.code.get(variant) ?? 0;
    if (have < Math.min(times, inRaw)) return false;
  }
  for (const [line, times] of own.trimmedCode) {
    const allowed = Math.max(
      ref.trimmedCode.get(line) ?? 0,
      raw.trimmedCode.get(line) ?? 0,
    );
    if (times > allowed) return false;
  }
  return true;
}

/**
 * Rend la sortie `isolated` de la prépasse si elle ne rend moins bien
 * qu'aucune des deux références : la prépasse de la base du lot
 * (`isolateLikeBase`, qui réindente le repère collé sous un élément) et
 * celle d'avant la reprise (`isolateLikeLot`). Sinon la sortie de la base,
 * si elle ne rend pas moins bien que celle d'avant la reprise ; sinon
 * `isolated` si elle ne rend pas moins bien que cette dernière ; sinon la
 * sortie d'avant la reprise.
 */
export function keepOrFallBack(markdown: string, isolated: string): string {
  const baseOutput = isolateLikeBase(markdown);
  const lotOutput = isolateLikeLot(markdown);
  if (isolated === baseOutput && isolated === lotOutput) return isolated;
  // Une même sortie n'est lue qu'une fois (`md2json` est le coût).
  const readings = new Map<string, Reading>();
  const read = (text: string): Reading => {
    let reading = readings.get(text);
    if (!reading) {
      reading = readDocument(text);
      readings.set(text, reading);
    }
    return reading;
  };
  const raw = read(markdown);
  const passes = (candidate: string, ref: string, distinctRanks = false) =>
    candidate === ref ||
    notWorse(read(candidate), read(ref), raw, distinctRanks);
  const keepsLot = passes(isolated, lotOutput);
  if (keepsLot && passes(isolated, baseOutput)) return isolated;
  // Entre les deux références, seuls les rangs posés comptent : une seconde
  // citation que le lot garde (dans une cellule, par exemple) ne pose pas
  // d'image de plus et ne fait pas rejeter la base.
  if (passes(baseOutput, lotOutput, true)) return baseOutput;
  // Les deux références se contredisent (la base pose un repère en faisant
  // du code d'une ligne de texte, par exemple) : celle d'avant la reprise
  // l'emporte, comme avant la base.
  return keepsLot ? isolated : lotOutput;
}
