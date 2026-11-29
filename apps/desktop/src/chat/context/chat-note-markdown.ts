import { backslashRuns } from "~/session/proposal-markdown-scan";
import { summaryBodyToMarkdown } from "~/session/summary-markdown";

// Image Markdown dont l'adresse est une URL `data:` (forme nue ou entre
// chevrons, titre facultatif), telle qu'écrite par json2md. Une adresse nue
// en base64 ne contient aucun blanc : elle s'arrête au premier, qui ne peut
// ouvrir qu'un titre ou précéder « ) ». Une autre adresse nue court jusqu'à
// la parenthèse fermante non échappée : serializeMarkdownImage n'échappe que
// `\`, `(` et `)` dans l'adresse, qui peut donc contenir espaces, guillemets,
// sauts de ligne et lignes vides (SVG collé).
//
// Lecture par un balayage à la main, linéaire, et non par une expression
// régulière (issue 800) : le motif précédent était quadratique sur une suite
// de « ![ » sans « ] » ou sur « ![a](data: » suivi de blancs (40 000
// caractères : 1 à 2 s sur le fil principal, à chaque message du chat), et
// débordait la pile sur une longue adresse entre chevrons non fermée. Sans
// lookbehind (JavaScriptCore). Aucun texte alternatif ne traverse une ligne
// vide. Une image base64 non fermée laisse le texte tel quel ; une image
// `data:` d'un autre encodage non fermée avale encore le texte jusqu'à la
// prochaine parenthèse fermante, comme avant : sinon une image SVG fermée
// dont la source contient une ligne vide partirait entière vers le modèle.

type Finder = (from: number) => number;

// Premier caractère accepté à partir de `from` (ou la longueur du texte). La
// dernière réponse est gardée : des requêtes croissantes ne relisent jamais
// un caractère, et le balayage reste linéaire.
function finder(text: string, accept: (index: number) => boolean): Finder {
  let lastFrom = -1;
  let lastFound = -1;
  return (from) => {
    if (lastFrom >= 0 && from >= lastFrom && from <= lastFound) {
      return lastFound;
    }
    let index = from;
    while (index < text.length && !accept(index)) index += 1;
    lastFrom = from;
    lastFound = index;
    return index;
  };
}

const SPACE = /\s/;

function dataImageScanner(text: string) {
  const runs = backslashRuns(text);
  const unescaped = (index: number) => runs[index] % 2 === 0;
  const isSpace = (index: number) =>
    index < text.length && SPACE.test(text[index]);
  const startsWithData = (index: number) =>
    text.slice(index, index + 5).toLowerCase() === "data:";
  // Début de chaque ligne vide (le saut de ligne qui l'ouvre), croissant ;
  // fins de ligne CRLF comprises.
  const blanks = Array.from(
    text.matchAll(/\n(?=[ \t\r]*\n)/g),
    (match) => match.index,
  );
  let blankCursor = 0;
  const altEnd = finder(text, (i) => text[i] === "]" && unescaped(i));
  const paren = finder(
    text,
    (i) => (text[i] === "(" || text[i] === ")") && unescaped(i),
  );
  const spaceAt = finder(text, (i) => SPACE.test(text[i]));
  const commaAt = finder(text, (i) => text[i] === ",");
  const angleEnd = finder(
    text,
    (i) => text[i] === "\n" || (text[i] === ">" && unescaped(i)),
  );
  const quoteEnd: Record<string, Finder> = {
    '"': finder(text, (i) => text[i] === '"' && unescaped(i)),
    "'": finder(text, (i) => text[i] === "'" && unescaped(i)),
  };
  // Une adresse nue dont la lecture a échoué jusqu'à cette position : toute
  // adresse qui commence avant échoue de même (même arrêt, titres candidats
  // inclus dans les siens), elle n'est pas relue.
  let bareFailedUntil = -1;
  // Dernier arrêt d'une adresse base64 et sa fin : l'issue ne dépend que de
  // l'arrêt, des adresses qui partagent le même blanc ne le relisent pas.
  let lastBase64Stop = -1;
  let lastBase64End = -1;

  function skipSpaces(from: number): number {
    let index = from;
    while (isSpace(index)) index += 1;
    return index;
  }

  // Dernier « > » d'une adresse entre chevrons et la fin qui le suit : les
  // ouvertures entre chevrons d'une même ligne partagent le même « > » (des
  // « > » croissants avec l'ouverture) ; la suite de blancs qui le suit n'est
  // pas relue à chaque ouverture. Cache propre à ce chemin : une ouverture
  // nue intercalée lit d'autres fins sans l'écraser.
  let lastAngleClose = -1;
  let lastAngleEnd = -1;

  function angleTail(close: number): number {
    if (close !== lastAngleClose) {
      lastAngleClose = close;
      lastAngleEnd = tail(close + 1);
    }
    return lastAngleEnd;
  }

  // Fin (exclue) de `\s+TITRE` facultatif puis `\s*)` à partir de `from`.
  function tail(from: number): number {
    const next = skipSpaces(from);
    const quote = text[next];
    if (next > from && (quote === '"' || quote === "'")) {
      const close = quoteEnd[quote](next + 1);
      const end = skipSpaces(close + 1);
      if (text[end] === ")") return end + 1;
    }
    return text[next] === ")" ? next + 1 : -1;
  }

  // Adresse nue en base64 : jusqu'au premier blanc ou à la première
  // parenthèse, puis titre facultatif et « ) ».
  function base64AddressEnd(start: number): number | null {
    const stop = Math.min(paren(start), spaceAt(start));
    const comma = commaAt(start);
    if (comma >= stop || comma - 7 < start) return null;
    if (text.slice(comma - 7, comma).toLowerCase() !== ";base64") return null;
    if (stop !== lastBase64Stop) {
      lastBase64Stop = stop;
      lastBase64End = text[stop] === ")" ? stop + 1 : tail(stop);
    }
    return lastBase64End;
  }

  // Autre adresse nue : la plus courte qui laisse un titre puis « ) », sinon
  // tout jusqu'à la première parenthèse non échappée si c'est « ) ».
  function bareEnd(start: number): number {
    const base64 = base64AddressEnd(start);
    if (base64 !== null) return base64;
    if (start < bareFailedUntil) return -1;
    const stop = paren(start);
    for (let index = start + 1; index < stop; index += 1) {
      const quote = text[index];
      if (quote !== '"' && quote !== "'") continue;
      if (!isSpace(index - 1) || !unescaped(index - 1)) continue;
      const end = tail(index - 1);
      if (end >= 0) return end;
    }
    if (text[stop] === ")") return stop + 1;
    bareFailedUntil = stop;
    return -1;
  }

  return {
    /** Vrai si le caractère en `index` est échappé (barres impaires devant). */
    escaped: (index: number) => !unescaped(index),
    /** Premier « ] » non échappé à partir de `from`. */
    altEnd,
    /** Début de la première ligne vide à partir de `from`. */
    blankFrom(from: number): number {
      while (blankCursor < blanks.length && blanks[blankCursor] < from) {
        blankCursor += 1;
      }
      return blankCursor < blanks.length ? blanks[blankCursor] : text.length;
    },
    /** Fin (exclue) de l'image `data:` dont le texte alternatif finit en `close`, ou -1. */
    imageEnd(close: number): number {
      if (text[close + 1] !== "(") return -1;
      const start = skipSpaces(close + 2);
      if (text[start] === "<" && startsWithData(start + 1)) {
        const end = angleEnd(start + 6);
        return text[end] === ">" ? angleTail(end) : -1;
      }
      return startsWithData(start) ? bareEnd(start + 5) : -1;
    },
  };
}

/**
 * Markdown sans le contenu des images `data:` (image collée sans pièce
 * jointe) : chaque image en ligne fermée telle que json2md l'écrit n'y laisse
 * que son texte alternatif, brut ; un lien `data:` précédé d'un « ! »
 * échappé y laisse ce « ! » et son texte. Restent telles quelles, base64
 * compris : une image non fermée, en référence ou en balise HTML ; des formes que json2md n'écrit pas, possibles dans un
 * corps rendu brut (Markdown hérité, corps JSON illisible) : crochets
 * appariés dans le texte alternatif, titre entre parenthèses, parenthèses
 * appariées dans l'adresse ; et un blanc dans une adresse base64 ou une ligne
 * vide dans le texte alternatif, que json2md recopie d'une balise `<img>`
 * collée dont l'attribut en contient (garantie bornée figée par les tests).
 * Couvre le contexte de session hydraté et les sections
 * de `note-files-search` ; l'outil `get_meeting` du chat (`tools/meetings.ts`,
 * lu côté Rust par `get_meeting_for_chat`) renvoie encore l'adresse `data:`
 * entière : exception connue, hors de ce retrait (issue 800).
 */
export function withoutDataImages(markdown: string): string {
  if (!markdown.includes("![")) return markdown;
  const scan = dataImageScanner(markdown);
  let result = "";
  let position = 0;
  let index = 0;
  for (
    let start = markdown.indexOf("![", index);
    start >= 0;
    start = markdown.indexOf("![", index)
  ) {
    // « \![ » est du texte suivi d'un lien (issue 800) : le « ! » reste, le
    // lien perd son adresse `data:` comme une image.
    const kept = scan.escaped(start) ? start + 1 : start;
    const close = scan.altEnd(start + 2);
    if (close >= markdown.length) break;
    // Première ligne vide après l'ouverture : `start` ne fait qu'avancer.
    const blank = scan.blankFrom(start + 2);
    if (blank < close) {
      index = blank + 1;
      continue;
    }
    const end = scan.imageEnd(close);
    if (end < 0) {
      // Toute image ouverte avant `close` finit son texte alternatif en
      // `close` : même échec.
      index = close + 1;
      continue;
    }
    result += markdown.slice(position, kept) + markdown.slice(start + 2, close);
    position = end;
    index = end;
  }
  return position === 0 ? markdown : result + markdown.slice(position);
}

/**
 * Markdown d'une note (synthèse ou mémo) pour le contexte du chat
 * (issue 800) : une image jointe y est désignée par `attachment://<nom du
 * fichier>`, que le modèle recopie pour la garder ; une image `data:` n'y
 * laisse que son texte alternatif. `fallback` (le Markdown de l'instantané)
 * sert quand le corps est illisible.
 */
export function noteMarkdownForChat(
  body: string | null | undefined,
  format: string | null | undefined,
  fallback: string | null | undefined,
): string {
  return withoutDataImages(
    summaryBodyToMarkdown(body ?? "", format ?? "") || (fallback ?? ""),
  );
}
