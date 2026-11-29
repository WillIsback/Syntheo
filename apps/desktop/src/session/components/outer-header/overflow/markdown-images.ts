// Images Markdown `![alt](destination "titre")` telles qu'écrites par json2md
// (issue 807) : texte alternatif échappé, destination entre chevrons ou nue
// (parenthèses échappées), titre facultatif (souvent le titre technique
// `char-editor-width=NN`). json2md n'échappe pas les espaces d'une adresse nue
// (image collée depuis du HTML) : la destination nue les accepte, jusqu'au
// titre ou à la parenthèse fermante.
//
// Balayage à la main, en temps linéaire : une expression régulière qui laisse
// les blancs se recouvrir (adresse, titre, parenthèse fermante) prenait un
// temps cubique sur « ![a]( » suivi de blancs, qu'un bloc de code peut
// contenir. Pas de lookbehind (mal traité par JavaScriptCore). Un caractère
// échappé (`\!`, que json2md écrit devant un lien collé à un « ! ») n'ouvre
// pas d'image. Le même passage repère le code (markdown-code.ts) : une image
// écrite dans du code n'en est pas une, et ni une balise de mention ni
// l'adresse d'un lien (non échappées) n'ouvrent de code. Limite : un code en ligne ouvert dans
// le texte alternatif d'une image qui aboutit ne compte pas (json2md échappe
// les accents graves d'un texte alternatif).

import { codeLayout, InlineCodeFinder, type Range } from "./markdown-code";

export type MarkdownImage = {
  start: number;
  end: number;
  // Texte alternatif tel qu'écrit, encore échappé.
  rawAlt: string;
  // Destination telle qu'écrite (chevrons compris), sans le titre.
  rawDestination: string;
};

function isSpace(char: string | undefined): boolean {
  return char !== undefined && /\s/.test(char);
}

// Un `\` échappe le caractère suivant, sauf une fin de ligne.
function isEscape(text: string, index: number): boolean {
  return (
    text[index] === "\\" && index + 1 < text.length && text[index + 1] !== "\n"
  );
}

// Balise écrite par json2md pour une mention, libellé non échappé (lecture
// du parseur de l'éditeur).
const MENTION_TAG =
  /<mention\s+data-id="[^"]*"\s+data-type="[^"]*"\s+data-label="[^"]*"\s*><\/mention>/y;

// Position de `char` à partir de `from`, ou la fin du texte.
function nextOf(text: string, char: string, from: number): number {
  const found = text.indexOf(char, from);
  return found < 0 ? text.length : found;
}

class ImageScanner {
  private readonly closingQuotes = new Map<number, number>();
  // Dernière destination entre chevrons lue : où sa lecture s'est arrêtée
  // (« > », fin de ligne ou barre oblique finale) et la fin de l'image qui en
  // résulte (-1 si aucune). Une destination qui commence avant cet arrêt s'y
  // arrête aussi et finit de même : inutile de la relire (issue 807).
  private angleStop = -1;
  private angleEnd = -1;
  // Texte alternatif d'une image ouverte qui a échoué : toute image ouverte
  // avant ce point s'arrête au même « ] » et échoue de la même façon.
  private failedAltEnd = -1;
  // Prochaines « ) » et fin de ligne après le dernier « ]( » lu, jamais
  // reculées (temps linéaire sur « ]( » répété).
  private nextParen = -1;
  private nextNewline = -1;

  constructor(private readonly text: string) {}

  scan(): MarkdownScan {
    const { text } = this;
    const images: MarkdownImage[] = [];
    const code: Range[] = [];
    const { fences, breaks } = codeLayout(text);
    const inline = new InlineCodeFinder(text, breaks);
    let fence = 0;
    let index = 0;
    while (index < text.length) {
      const block = fences[fence];
      const fenceStart = block?.start ?? text.length;
      if (block && index >= fenceStart) {
        code.push(block);
        index = Math.max(index, block.end);
        fence++;
        continue;
      }
      if (isEscape(text, index)) {
        index += 2;
        continue;
      }
      const skipped = this.skipUnescaped(index);
      if (skipped > index) {
        code.push({ start: index, end: skipped });
        index = skipped;
        continue;
      }
      if (text[index] === "`") {
        let runEnd = index;
        while (text[runEnd] === "`") runEnd++;
        const end = inline.end(index, runEnd - index);
        if (end >= 0) code.push({ start: index, end });
        index = end >= 0 ? end : runEnd;
        continue;
      }
      if (
        text[index] !== "!" ||
        text[index + 1] !== "[" ||
        index < this.failedAltEnd
      ) {
        index++;
        continue;
      }
      const altEnd = this.altEnd(index + 2);
      const tail = text[altEnd] === "]" ? this.tail(altEnd + 1) : null;
      // Un bloc délimité coupe le paragraphe : pas d'image à cheval dessus.
      if (tail && tail.end <= fenceStart) {
        images.push({
          start: index,
          end: tail.end,
          rawAlt: text.slice(index + 2, altEnd),
          rawDestination: tail.destination,
        });
        index = tail.end;
      } else {
        this.failedAltEnd = altEnd;
        index += 2;
      }
    }
    return { images, code };
  }

  // Fin d'une balise de mention qui commence en `index`, ou d'une adresse de
  // lien dont le « ]( » commence en `index` (index si aucune) : json2md n'y
  // échappe rien, elles restent telles qu'écrites et un accent grave qu'elles
  // contiennent n'ouvre pas de code. Tout « ]( » compte, sans chercher son
  // « [ », et l'adresse va jusqu'à la première « ) » de la même ligne, même
  // vide (la règle des liens, elle, ne s'arrête pas à la fin de ligne).
  private skipUnescaped(index: number): number {
    const { text } = this;
    if (text[index] === "<") {
      MENTION_TAG.lastIndex = index;
      return MENTION_TAG.test(text) ? MENTION_TAG.lastIndex : index;
    }
    if (text[index] !== "]" || text[index + 1] !== "(") return index;
    if (this.nextParen < index) this.nextParen = nextOf(text, ")", index);
    if (this.nextNewline < index) this.nextNewline = nextOf(text, "\n", index);
    return this.nextParen < this.nextNewline ? this.nextParen + 1 : index;
  }

  // Position du « ] » qui ferme le texte alternatif, ou de ce qui l'empêche.
  private altEnd(from: number): number {
    const { text } = this;
    let index = from;
    while (index < text.length && text[index] !== "]") {
      if (text[index] === "\\") {
        if (!isEscape(text, index)) return index;
        index += 2;
      } else {
        index++;
      }
    }
    return index;
  }

  private tail(open: number): { end: number; destination: string } | null {
    const { text } = this;
    if (text[open] !== "(") return null;
    let start = open + 1;
    while (isSpace(text[start])) start++;
    if (text[start] === "<") {
      const angled = this.angledTail(start);
      if (angled) return angled;
    }
    return this.bareTail(open + 1);
  }

  private angledTail(
    start: number,
  ): { end: number; destination: string } | null {
    const { text } = this;
    if (start < this.angleStop) {
      return this.angleEnd < 0
        ? null
        : {
            end: this.angleEnd,
            destination: text.slice(start, this.angleStop + 1),
          };
    }
    let index = start + 1;
    while (index < text.length && text[index] !== ">" && text[index] !== "\n") {
      if (text[index] === "\\") {
        if (!isEscape(text, index)) break;
        index += 2;
      } else {
        index++;
      }
    }
    this.angleStop = index;
    this.angleEnd = text[index] === ">" ? this.afterDestination(index + 1) : -1;
    return this.angleEnd < 0
      ? null
      : { end: this.angleEnd, destination: text.slice(start, index + 1) };
  }

  // Après la destination : titre facultatif précédé d'un blanc, puis « ) ».
  private afterDestination(from: number): number {
    const { text } = this;
    let index = from;
    while (isSpace(text[index])) index++;
    if (text[index] === ")") return index + 1;
    if (index === from) return -1;
    return this.titleEnd(index);
  }

  // Fin (après « ) ») d'un titre qui commence à `quote`, ou -1.
  private titleEnd(quote: number): number {
    const { text } = this;
    if (text[quote] !== '"' && text[quote] !== "'") return -1;
    const closing = this.closingQuote(quote);
    if (closing < 0) return -1;
    let index = closing + 1;
    while (isSpace(text[index])) index++;
    return text[index] === ")" ? index + 1 : -1;
  }

  private closingQuote(quote: number): number {
    const cached = this.closingQuotes.get(quote);
    if (cached !== undefined) return cached;
    const { text } = this;
    let closing = -1;
    let index = quote + 1;
    while (index < text.length) {
      if (text[index] === "\\") {
        if (!isEscape(text, index)) break;
        index += 2;
      } else if (text[index] === text[quote]) {
        closing = index;
        break;
      } else {
        index++;
      }
    }
    this.closingQuotes.set(quote, closing);
    return closing;
  }

  // Destination nue : jusqu'à la parenthèse fermante, ou jusqu'au blanc qui
  // précède le titre. Ni « ( », ni fin de ligne.
  private bareTail(start: number): { end: number; destination: string } | null {
    const { text } = this;
    let index = start;
    while (index < text.length) {
      const char = text[index];
      if (char === ")") {
        return { end: index + 1, destination: text.slice(start, index) };
      }
      if (isSpace(char)) {
        let next = index;
        while (isSpace(text[next])) next++;
        const end = text[next] === ")" ? next + 1 : this.titleEnd(next);
        if (end >= 0) {
          return { end, destination: text.slice(start, index) };
        }
        if (text.slice(index, next).includes("\n")) return null;
        index = next;
        continue;
      }
      if (char === "(") return null;
      if (char === "\\") {
        if (!isEscape(text, index)) return null;
        index += 2;
        continue;
      }
      index++;
    }
    return null;
  }
}

export type MarkdownScan = {
  /** Images hors code, dans l'ordre. */
  images: MarkdownImage[];
  /**
   * Passages tels qu'écrits (blocs délimités, code en ligne, balises de
   * mention, adresses de liens), dans l'ordre.
   */
  code: Range[];
};

/** Images et code d'un Markdown, sans chevauchement, en un passage. */
export function scanMarkdown(text: string): MarkdownScan {
  return new ImageScanner(text).scan();
}

const MARKDOWN_ESCAPE = /\\([!-/:-@[-`{-~])/g;

export function unescapeMarkdown(text: string): string {
  return text.replace(MARKDOWN_ESCAPE, "$1");
}

export function imageDestination(raw: string): string {
  const inner = raw.startsWith("<") ? raw.slice(1, -1) : raw;
  return unescapeMarkdown(inner).trim();
}

const TOKEN_OPEN = "";
const TOKEN_CLOSE = "";
const TOKEN = /(\d+)/g;

/**
 * Remplace chaque image par son rendu, à l'abri des règles appliquées ensuite
 * au texte (titres, puces, gras) : le rendu, même vide, est mis de côté
 * derrière un jeton et remis par `restore` (un élément de liste réduit à une
 * image sans rendu reste donc une ligne à part). `restore` accepte un autre
 * rendu des images, pour la description d'un lien qui les entoure. Avec
 * `escapes`, un caractère échappé hors image et hors code (`\#`, `\*`) est mis
 * de côté de même et remis sans sa barre oblique ; json2md n'échappe pas le
 * code, qui reste tel qu'écrit, sans image lue. Un texte qui contient déjà
 * les caractères réservés reçoit les rendus directement et garde ses
 * échappements.
 */
export function protectMarkdownImages(
  content: string,
  render: (image: MarkdownImage) => string,
  { escapes = false }: { escapes?: boolean } = {},
): {
  text: string;
  restore: (text: string, as?: (image: MarkdownImage) => string) => string;
} {
  const protect =
    !content.includes(TOKEN_OPEN) && !content.includes(TOKEN_CLOSE);
  const saved: { rendered: string; image?: MarkdownImage }[] = [];
  const save = (rendered: string, image?: MarkdownImage) => {
    saved.push({ rendered, image });
    return `${TOKEN_OPEN}${saved.length - 1}${TOKEN_CLOSE}`;
  };
  const prose = (from: number, to: number) => {
    const segment = content.slice(from, to);
    return protect && escapes
      ? segment.replace(MARKDOWN_ESCAPE, (_escape, char: string) => save(char))
      : segment;
  };
  const { images, code } = scanMarkdown(content);
  let next = 0;
  // Texte entre deux images : le code qu'il contient reste tel qu'écrit.
  const between = (from: number, to: number) => {
    let out = "";
    let at = from;
    for (
      let range = code[next];
      range && range.start < to;
      range = code[next]
    ) {
      out += prose(at, range.start) + content.slice(range.start, range.end);
      at = range.end;
      next++;
    }
    return out + prose(at, to);
  };
  let text = "";
  let last = 0;
  for (const image of images) {
    const rendered = render(image);
    text += between(last, image.start);
    text += protect ? save(rendered, image) : rendered;
    last = image.end;
  }
  text += between(last, content.length);
  return {
    text,
    restore: (value, as) =>
      saved.length === 0
        ? value
        : value.replace(TOKEN, (token, index: string) => {
            const entry = saved[Number(index)];
            if (!entry) return token;
            return as && entry.image ? as(entry.image) : entry.rendered;
          }),
  };
}

/**
 * Lien `[texte](adresse)` des sorties texte et Org : même lecture que
 * l'ancienne règle `/\[([^\]]+)\]\(([^)]+)\)/g` (texte jusqu'au premier « ] »,
 * adresse jusqu'à la première « ) », aucun des deux vide), en temps linéaire.
 * L'expression relisait la suite du texte depuis chaque « [ » sans
 * correspondance : temps quadratique sur « [ » répété (issue 807).
 */
export function replaceMarkdownLinks(
  text: string,
  render: (label: string, destination: string) => string,
): string {
  let out = "";
  let last = 0;
  let index = text.indexOf("[");
  while (index >= 0) {
    // Tout « [ » situé avant ce « ] » s'y arrête aussi et finit de même.
    const close = text.indexOf("]", index + 1);
    if (close < 0) break;
    if (close > index + 1 && text[close + 1] === "(") {
      const end = text.indexOf(")", close + 2);
      // Plus aucune « ) » : aucun lien plus loin.
      if (end < 0) break;
      if (end > close + 2) {
        out += text.slice(last, index);
        out += render(text.slice(index + 1, close), text.slice(close + 2, end));
        last = end + 1;
        index = text.indexOf("[", last);
        continue;
      }
    }
    index = text.indexOf("[", close + 1);
  }
  return out + text.slice(last);
}
