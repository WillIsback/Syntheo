import {
  attachmentIdFromImageSrc,
  attachmentImageSrc,
} from "@syntheo/editor/markdown";

import {
  type BodyImage,
  bodyImageId,
  bodyImages,
} from "~/session/attachment-ids";

// Images jointes du Markdown d'une proposition (issue 800). Le Markdown
// proposé par le chat, le CLI ou le MCP désigne une image de trois façons :
// `attachment://<id>` (identifiant écrit par Syntheo et recopié), `![alt](
// "char-editor-width=N")` (json2md sans identifiant, contexte du chat) ou
// `![alt]()` / `![alt](<>)` (sérialisation Rust). À la différence de
// `withSummaryAttachmentImages` (summary-markdown.ts), qui réécrit toute image
// rapprochée et sert au côté actuel de la relecture, un identifiant explicite
// connu prime ici : il n'est jamais réécrit et sort sa pièce jointe des
// candidates du rapprochement par ordre et texte alternatif.

// `![alt](destination "titre")`. La destination est capturée à part, et un
// titre seul (`![alt]( "char-editor-width=60")`) n'est pas pris pour elle.
const MARKDOWN_IMAGE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(<(?:\\.|[^\\>\n])*>|(?:\\.|[^\s()"'\\])(?:\\.|[^\s()\\])*)?((?:\s+(?:"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'))?)\s*\)/g;

// Même motif, ancré à une position (découpage du code en ligne).
const IMAGE_AT = new RegExp(MARKDOWN_IMAGE.source, "y");

const WIDTH_TITLE = /^char-editor-width=\d{1,3}(?:\||$)/;

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function destinationAttachmentId(destination: string | undefined) {
  if (!destination) return null;
  const raw = destination.startsWith("<")
    ? destination.slice(1, -1)
    : destination;
  return attachmentIdFromImageSrc(unescapeMarkdown(raw));
}

// Titre de l'image avec la largeur de la note quand le Markdown n'en porte
// pas (sérialisation Rust : ni titre ni largeur). Sans largeur connue, le
// titre est laissé tel quel et le parseur pose la largeur par défaut.
function titleWithWidth(title: string, width: number | null): string {
  if (width === null) return title;
  const trimmed = title.trim();
  const inner = trimmed ? unescapeMarkdown(trimmed.slice(1, -1)) : "";
  if (WIDTH_TITLE.test(inner)) return title;
  const metadata = inner
    ? `char-editor-width=${width}|${inner}`
    : `char-editor-width=${width}`;
  return ` "${metadata.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Ouverture ou fermeture d'un bloc de code délimité (``` ou ~~~), quelle que
// soit son indentation (bloc dans une liste ou une citation).
const FENCE = /^[ \t>]*(`{3,}|~{3,})/;

type MarkdownSegment = { text: string; code: boolean };

// Découpe hors d'un bloc délimité : les portions de code en ligne (même
// nombre d'accents graves à l'ouverture et à la fermeture, sans traverser une
// ligne vide) sont du code. Une suite d'accents sans fermeture reste du texte.
function splitInlineCode(text: string, segments: MarkdownSegment[]): void {
  const push = (part: string, code: boolean) => {
    if (part) segments.push({ text: part, code });
  };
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
    const run = text.slice(index, end);
    const closing = new RegExp(`(?<!\`)${run}(?!\`)`, "g");
    closing.lastIndex = end;
    const close = closing.exec(text);
    const blank = /\n[ \t]*\n/g;
    blank.lastIndex = end;
    const paragraphEnd = blank.exec(text)?.index ?? text.length;
    if (!close || close.index >= paragraphEnd) {
      index = end;
      continue;
    }
    push(text.slice(start, index), false);
    push(text.slice(index, close.index + run.length), true);
    start = close.index + run.length;
    index = start;
  }
  push(text.slice(start), false);
}

// Segments du Markdown : le code (blocs délimités, code en ligne) est rendu
// tel quel par md2json, une image qui s'y écrit n'est donc pas une image
// (issue 800). Un bloc non fermé court jusqu'à la fin, comme en CommonMark.
function markdownSegments(markdown: string): MarkdownSegment[] {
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
        segments.push({ text: code, code: true });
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
  if (code) segments.push({ text: code, code: true });
  return segments;
}

export type ProposalImageOptions = {
  /** Identifiants connus de la session (`loadKnownAttachmentIds`). */
  knownIds?: ReadonlySet<string>;
  /**
   * Reprendre la largeur d'une image de la note quand le Markdown n'en porte
   * pas. À l'application seulement : dans la relecture, le titre ajouté
   * ferait apparaître la ligne de l'image comme modifiée.
   */
  restoreWidths?: boolean;
};

/**
 * Markdown proposé dont les images jointes sont désignées par
 * `attachment://<id>` : identifiant explicite connu gardé tel quel, autres
 * images rapprochées dans l'ordre et par texte alternatif des images de la
 * note qui restent. Une image sans correspondance garde son adresse, que
 * `md2json` réduit ensuite à son texte alternatif. Une image de la note que la
 * proposition omet n'est pas rajoutée : la proposition remplace la note.
 */
export function withProposalAttachmentImages(
  markdown: string,
  noteBody: string | null | undefined,
  options: ProposalImageOptions = {},
): string {
  if (!markdown) return markdown;
  const images = bodyImages(noteBody);
  const known = new Set(options.knownIds);
  for (const image of images) {
    const id = bodyImageId(image);
    if (id) known.add(id);
  }
  if (known.size === 0) return markdown;

  const segments = markdownSegments(markdown);
  const explicit = new Set<string>();
  for (const segment of segments) {
    if (segment.code) continue;
    for (const match of segment.text.matchAll(MARKDOWN_IMAGE)) {
      const id = destinationAttachmentId(match[2]);
      if (id && known.has(id)) explicit.add(id);
    }
  }
  const candidates = images.filter((image) => {
    const id = bodyImageId(image);
    return !(id && explicit.has(id));
  });
  const widthOf = (image: BodyImage | undefined) =>
    options.restoreWidths ? (image?.editorWidth ?? null) : null;

  // Rapprochement par ordre et texte alternatif d'abord ; sans résultat, la
  // première candidate inutilisée de même texte alternatif, où qu'elle soit
  // (proposition qui ne fait que réordonner les images). Une image de la note
  // n'est jamais attribuée deux fois.
  const used = new Set<number>();
  let next = 0;
  const matchCandidate = (alt: string) => {
    const unused = (image: BodyImage, position: number) =>
      !used.has(position) && image.alt === alt;
    const inOrder = candidates.findIndex(
      (image, position) => position >= next && unused(image, position),
    );
    if (inOrder >= 0) {
      next = inOrder + 1;
      return inOrder;
    }
    return candidates.findIndex(unused);
  };

  const rewrite = (
    token: string,
    rawAlt: string,
    destination: string | undefined,
    title: string,
  ) => {
    const id = destinationAttachmentId(destination);
    if (id && known.has(id)) {
      const width = widthOf(images.find((image) => bodyImageId(image) === id));
      return width === null
        ? token
        : `![${rawAlt}](${destination}${titleWithWidth(title, width)})`;
    }
    const index = matchCandidate(unescapeMarkdown(rawAlt));
    if (index < 0) return token;
    used.add(index);
    const image = candidates[index];
    const imageId = bodyImageId(image);
    if (!imageId) return token;
    return `![${rawAlt}](${attachmentImageSrc(imageId)}${titleWithWidth(
      title,
      widthOf(image),
    )})`;
  };
  return segments
    .map((segment) =>
      segment.code
        ? segment.text
        : segment.text.replace(MARKDOWN_IMAGE, rewrite),
    )
    .join("");
}

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
};

/**
 * Après `md2json` : une image que la note désignait par un identifiant
 * partagé (`sharedAttachmentId`) le redevient, au lieu de passer pour une
 * pièce jointe de la session.
 */
export function restoreSharedAttachmentImages<T>(
  doc: T,
  noteBody: string | null | undefined,
): T {
  const shared = new Map<string, string | null>();
  const plain = new Set<string>();
  for (const image of bodyImages(noteBody)) {
    if (image.sharedAttachmentId) {
      shared.set(image.sharedAttachmentId, image.attachmentId);
    } else if (image.attachmentId) {
      plain.add(image.attachmentId);
    }
  }
  if (shared.size === 0) return doc;

  const visit = (value: unknown): unknown => {
    if (!value || typeof value !== "object") return value;
    const node = value as JsonNode;
    const id = node.type === "image" ? node.attrs?.attachmentId : null;
    const restored =
      typeof id === "string" && shared.has(id) && !plain.has(id)
        ? {
            attrs: {
              ...node.attrs,
              sharedAttachmentId: id,
              attachmentId: shared.get(id) ?? null,
            },
          }
        : {};
    return {
      ...node,
      ...restored,
      ...(Array.isArray(node.content)
        ? { content: node.content.map(visit) }
        : {}),
    };
  };
  return visit(doc) as T;
}
