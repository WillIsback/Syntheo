// Code d'un Markdown écrit par json2md (issue 807) : blocs délimités et code
// en ligne, que json2md n'échappe pas. Les sorties texte et Org en gardent le
// contenu tel qu'écrit (ni échappement retiré, ni image lue).
//
// Lecture CommonMark simplifiée, en temps linéaire :
// - bloc délimité : ligne d'ouverture « ``` » ou « ~~~ » (trois au moins),
//   précédée de blancs ou de marques de citation « > » (élément de liste,
//   citation) ; l'info d'une clôture d'accents graves n'en contient pas. Il se
//   ferme sur une ligne du même caractère, au moins aussi longue, avec autant
//   de « > » et au plus trois espaces de plus que l'ouverture (une clôture
//   indentée de quatre espaces est du contenu), sinon à la fin du texte ;
// - code en ligne : suite de n accents graves non échappée, fermée par la
//   prochaine suite d'exactement n accents graves du même paragraphe (ni
//   ligne vide ni bloc délimité entre les deux) ; sans fermeture, la suite
//   reste du texte.
// Limites : le bloc indenté de quatre espaces n'est pas reconnu (json2md n'en
// écrit pas), et l'indentation d'une ouverture est prise pour celle de son
// conteneur.

export type Range = { start: number; end: number };

const FENCE_OPEN = /^([ \t>]*)(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^([ \t>]*)(`{3,}|~{3,})[ \t]*$/;

type Fence = { char: string; length: number; quotes: number; indent: number };

// Marques de citation et indentation (après la dernière marque et l'espace
// qui la suit) d'un préfixe de ligne.
function container(prefix: string): { quotes: number; indent: number } {
  const last = prefix.lastIndexOf(">");
  let rest = prefix.slice(last + 1);
  if (last >= 0 && (rest.startsWith(" ") || rest.startsWith("\t"))) {
    rest = rest.slice(1);
  }
  return {
    quotes: prefix.split(">").length - 1,
    indent: rest.length,
  };
}

function opening(line: string): Fence | null {
  const match = FENCE_OPEN.exec(line);
  if (!match) return null;
  const [, prefix = "", run = "", info = ""] = match;
  if (run.startsWith("`") && info.includes("`")) return null;
  return { char: run[0] ?? "", length: run.length, ...container(prefix) };
}

function closes(line: string, fence: Fence): boolean {
  const match = FENCE_CLOSE.exec(line);
  if (!match) return false;
  const [, prefix = "", run = ""] = match;
  const { quotes, indent } = container(prefix);
  return (
    run[0] === fence.char &&
    run.length >= fence.length &&
    quotes === fence.quotes &&
    indent <= fence.indent + 3
  );
}

export type CodeLayout = {
  /** Blocs délimités, lignes de clôture comprises, dans l'ordre. */
  fences: Range[];
  /** Débuts de ligne vide ou de bloc délimité, dans l'ordre. */
  breaks: number[];
};

export function codeLayout(text: string): CodeLayout {
  const fences: Range[] = [];
  const breaks: number[] = [];
  let open: { fence: Fence; start: number } | null = null;
  let lineStart = 0;
  while (lineStart <= text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    const next = newline < 0 ? text.length + 1 : newline + 1;
    if (open) {
      if (closes(line, open.fence)) {
        fences.push({ start: open.start, end: lineEnd });
        open = null;
      }
    } else {
      const fence = opening(line);
      if (fence) {
        open = { fence, start: lineStart };
        breaks.push(lineStart);
      } else if (line.trim() === "") {
        breaks.push(lineStart);
      }
    }
    lineStart = next;
  }
  if (open) fences.push({ start: open.start, end: text.length });
  return { fences, breaks };
}

/**
 * Fermeture du code en ligne : prochaine suite d'exactement n accents graves
 * avant la limite du paragraphe. Les positions demandées vont croissant : un
 * pointeur par longueur et un pour les limites, jamais reculés.
 */
export class InlineCodeFinder {
  private readonly runs = new Map<number, number[]>();
  private readonly cursors = new Map<number, number>();
  private breakCursor = 0;

  constructor(
    text: string,
    private readonly breaks: number[],
  ) {
    let index = text.indexOf("`");
    while (index >= 0) {
      let end = index;
      while (text[end] === "`") end++;
      const positions = this.runs.get(end - index) ?? [];
      positions.push(index);
      this.runs.set(end - index, positions);
      index = text.indexOf("`", end);
    }
  }

  /** Fin (après la fermeture) du code ouvert en `open`, ou -1. */
  end(open: number, length: number): number {
    const { breaks } = this;
    while (
      this.breakCursor < breaks.length &&
      (breaks[this.breakCursor] ?? 0) <= open
    ) {
      this.breakCursor++;
    }
    const limit = breaks[this.breakCursor] ?? Number.POSITIVE_INFINITY;
    const positions = this.runs.get(length) ?? [];
    let cursor = this.cursors.get(length) ?? 0;
    while (cursor < positions.length && (positions[cursor] ?? 0) <= open) {
      cursor++;
    }
    this.cursors.set(length, cursor);
    const close = positions[cursor];
    return close !== undefined && close < limit ? close + length : -1;
  }
}
