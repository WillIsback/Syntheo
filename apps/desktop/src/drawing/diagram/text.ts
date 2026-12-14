// Coupure des libellés d'un schéma : deux lignes au plus, sans petit mot
// (article, préposition) laissé seul en fin de ligne, ellipse au-delà.

const SHORT_WORDS = new Set([
  "à",
  "au",
  "aux",
  "de",
  "des",
  "du",
  "en",
  "et",
  "la",
  "le",
  "les",
  "l'",
  "d'",
  "par",
  "pour",
  "sur",
  "un",
  "une",
  "a",
  "an",
  "and",
  "of",
  "the",
  "to",
]);

export type Measure = (text: string) => number;

const ELLIPSIS = "…";

function fitWithEllipsis(text: string, width: number, measure: Measure) {
  let candidate = text;
  while (candidate.length > 0 && measure(candidate + ELLIPSIS) > width) {
    candidate = candidate.slice(0, -1);
  }
  return candidate.trimEnd() + ELLIPSIS;
}

// Coupe un mot plus large que la ligne en morceaux qui tiennent.
function splitLongWord(word: string, width: number, measure: Measure) {
  const parts: string[] = [];
  let rest = word;
  while (rest.length > 0 && measure(rest) > width) {
    let end = rest.length - 1;
    while (end > 1 && measure(rest.slice(0, end)) > width) end--;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Coupe `label` en lignes d'au plus `width` px selon `measure`, sur
 * `maxLines` lignes ; la dernière se termine par « … » si le texte ne tient
 * pas. Chaque ligne écrite par l'utilisateur (issue 991) est gardée et
 * coupée à part, sur `maxLines` lignes au plus.
 */
export function wrapLabel(
  label: string,
  width: number,
  measure: Measure,
  maxLines = 2,
): string[] {
  return label
    .split("\n")
    .flatMap((line) => wrapLine(line, width, measure, maxLines));
}

function wrapLine(
  label: string,
  width: number,
  measure: Measure,
  maxLines: number,
): string[] {
  const words = label
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word) => splitLongWord(word, width, measure));
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current: string[] = [];
  for (const word of words) {
    const next = [...current, word].join(" ");
    if (current.length === 0 || measure(next) <= width) {
      current.push(word);
      continue;
    }
    // Un petit mot en fin de ligne passe à la ligne suivante.
    const carried: string[] = [];
    while (
      current.length > 1 &&
      SHORT_WORDS.has((current[current.length - 1] ?? "").toLowerCase())
    ) {
      carried.unshift(current.pop() as string);
    }
    lines.push(current.join(" "));
    current = [...carried, word];
  }
  if (current.length) lines.push(current.join(" "));

  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const overflow = lines.slice(maxLines - 1).join(" ");
  kept[maxLines - 1] = fitWithEllipsis(overflow, width, measure);
  return kept;
}

/**
 * Lignes sous le libellé d'un nœud : le détail (souvent écrit sur le
 * croquis) puis la personne. Une personne ajoutée ne masque plus un détail
 * dessiné (banc 12c, « Borée / Cirrus »).
 */
/**
 * Lignes au plus du détail et de la personne d'un nœud, chacun : trop long,
 * il se replie au lieu d'élargir la boîte (QA 0.10.0-18, D-C2 bis).
 */
export const SUB_MAX_LINES = 2;

export function secondLines(node: {
  label: string;
  sub?: string;
  person?: string;
}): string[] {
  return [node.sub, node.person].filter((line): line is string =>
    Boolean(line),
  );
}
