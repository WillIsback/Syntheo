import { attachmentImageSrc, json2md } from "@syntheo/editor/markdown";

// Image jointe dans le Markdown d'une synthèse affiché en lecture seule
// (version précédente, relecture d'une proposition ; issue 697) : elle est
// désignée par l'identifiant de sa pièce jointe, `attachment://<id>`, jamais
// par une adresse de fichier. Seul le rendu de ces vues la résout, et
// seulement si la session connaît cette pièce jointe. Le codec vit dans
// l'éditeur (issue 800), qui s'en sert aussi pour relire ces images.
export {
  attachmentIdFromImageSrc,
  attachmentImageSrc,
} from "@syntheo/editor/markdown";

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
  [key: string]: unknown;
};

function imageAttachmentId(node: JsonNode): string | null {
  // Même ordre que l'affichage de la note (`ResizableImageView`).
  for (const key of ["sharedAttachmentId", "attachmentId"]) {
    const value = node.attrs?.[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function withAttachmentImageSources(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const node = value as JsonNode;
  const attachmentId = node.type === "image" ? imageAttachmentId(node) : null;
  const content = Array.isArray(node.content)
    ? node.content.map(withAttachmentImageSources)
    : node.content;
  return {
    ...node,
    ...(attachmentId
      ? { attrs: { ...node.attrs, src: attachmentImageSrc(attachmentId) } }
      : {}),
    ...(content !== undefined ? { content } : {}),
  };
}

/**
 * Markdown d'un corps de synthèse pour les vues en lecture seule : comme
 * `json2md`, mais une image jointe y garde l'identifiant de sa pièce jointe
 * (`attachment://<id>`) au lieu d'une adresse locale, ou de rien du tout
 * quand la note n'enregistre que l'identifiant (issue 661).
 */
export function summaryBodyToMarkdown(body: string, format: string): string {
  if (!body || format === "markdown") return body ?? "";
  try {
    return json2md(
      withAttachmentImageSources(JSON.parse(body)) as Parameters<
        typeof json2md
      >[0],
    );
  } catch (error) {
    // Nom de l'erreur seulement : le message d'un JSON.parse (V8) cite le
    // début du corps, et ce chemin est lu à chaque message du chat
    // (issue 800).
    console.error(
      "[session] failed to read a summary body",
      error instanceof Error ? error.name : typeof error,
    );
    return "";
  }
}

// Image restée sans adresse après `withAttachmentImageSources` (ni pièce
// jointe, ni `src`) : json2md l'écrirait « ![alt]() ». Elle est réduite à son
// texte alternatif, ou retirée s'il est vide (issue 807). L'image d'une note
// est un bloc : son texte prend sa place dans un paragraphe, sauf au fil d'un
// bloc de texte (paragraphe, titre). Un texte nu dans une cellule de tableau
// faisait échouer json2md (section exportée vide) ; dans une liste ou une
// citation, il était collé au bloc suivant, sans échappement en début de ligne.
const TEXTBLOCKS = new Set(["paragraph", "heading"]);
// Conteneurs qui commencent par un paragraphe : un paragraphe de tête vide
// suivi d'une image reçoit son texte, comme json2md y fait entrer l'image.
const PARAGRAPH_FIRST = new Set(["listItem", "taskItem"]);

function isLostImage(value: unknown): value is JsonNode {
  if (!value || typeof value !== "object") return false;
  const node = value as JsonNode;
  if (node.type !== "image") return false;
  const src = node.attrs?.src;
  return !(typeof src === "string" && src.length > 0);
}

function altText(node: JsonNode): JsonNode[] {
  const alt = node.attrs?.alt;
  return typeof alt === "string" && alt.length > 0
    ? [{ type: "text", text: alt }]
    : [];
}

function isEmptyParagraph(value: unknown): value is JsonNode {
  if (!value || typeof value !== "object") return false;
  const node = value as JsonNode;
  return (
    node.type === "paragraph" &&
    (!Array.isArray(node.content) || node.content.length === 0)
  );
}

function withoutEmptyImages(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const node = value as JsonNode;
  if (!Array.isArray(node.content)) return node;
  const children: unknown[] = node.content;
  const inText = TEXTBLOCKS.has(node.type as string);
  const content: unknown[] = [];
  children.forEach((child, index) => {
    if (!isLostImage(child)) {
      content.push(withoutEmptyImages(child));
      return;
    }
    const text = altText(child);
    if (inText) {
      content.push(...text);
    } else if (text.length > 0) {
      const head = content[0];
      if (
        index === 1 &&
        PARAGRAPH_FIRST.has(node.type as string) &&
        isEmptyParagraph(head)
      ) {
        content[0] = { ...head, content: text };
      } else {
        content.push({ type: "paragraph", content: text });
      }
    }
  });
  return { ...node, content };
}

/**
 * Markdown d'un contenu de note (mémo ou synthèse) pour les sorties texte :
 * export Markdown, texte, Org et PDF (issue 807). Comme `summaryBodyToMarkdown`,
 * une image jointe y est désignée par `attachment://<id>` ; une image sans
 * adresse ni pièce jointe devient son texte alternatif, jamais « ![]() ».
 * Un contenu qui n'est pas un document JSON donne, comme avant, une chaîne
 * vide : un corps enregistré en Markdown est déjà converti en JSON à la
 * lecture (`mapSessionRow`, `mapEnhancedNoteRow`).
 *
 * Hors périmètre : le nœud `fileAttachment` (même pour une image) reste un lien
 * vers sa pièce jointe, avec sa propre règle d'identifiant.
 */
// Mention @ du Markdown portable (issue 938) : « @Nom », comme à l'écran,
// avec ses marques. json2md l'écrirait sinon en balise <mention data-id=…>,
// que seul l'éditeur sait relire. Une mention sans nom est retirée.
function withMentionsAsText(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const node = value as JsonNode;
  if (!Array.isArray(node.content)) return node;
  const content = node.content.flatMap((child: unknown) => {
    const inner = child as JsonNode | null;
    if (inner?.type !== "mention-@") return [withMentionsAsText(child)];
    const label = inner.attrs?.label;
    if (typeof label !== "string" || !label.trim()) return [];
    const marks = inner.marks;
    return [
      { type: "text", text: `@${label.trim()}`, ...(marks ? { marks } : {}) },
    ];
  });
  return { ...node, content };
}

export function noteContentToPortableMarkdown(
  content: string | null | undefined,
): string {
  if (!content) return "";
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== "object") return "";
    const doc = withMentionsAsText(
      withoutEmptyImages(withAttachmentImageSources(parsed)),
    );
    return json2md(doc as Parameters<typeof json2md>[0]);
  } catch (error) {
    // Nom de l'erreur seulement, comme `summaryBodyToMarkdown` : le message
    // d'un JSON.parse (V8) cite le début du corps de la note (issue 807).
    console.error(
      "[session] failed to read a note body",
      error instanceof Error ? error.name : typeof error,
    );
    return "";
  }
}

type NoteImage = { alt: string; attachmentId: string | null };

function collectNoteImages(value: unknown, images: NoteImage[]): void {
  if (!value || typeof value !== "object") return;
  const node = value as JsonNode;
  if (node.type === "image") {
    const alt = node.attrs?.alt;
    images.push({
      alt: typeof alt === "string" ? alt : "",
      attachmentId: imageAttachmentId(node),
    });
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectNoteImages(child, images);
  }
}

// `![alt](destination "titre")` tel qu'écrit par json2md ou par la
// sérialisation Rust (`<>` pour une destination vide ou avec espaces).
const MARKDOWN_IMAGE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(?:<(?:\\.|[^\\>\n])*>|[^\s()]*)((?:\s+(?:"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'))?)\s*\)/g;

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

/**
 * Markdown d'une synthèse enregistré ailleurs (proposition du CLI ou du MCP,
 * calculée côté Rust ; issue 697) : chaque image y est rapprochée, dans
 * l'ordre et par son texte alternatif, des images du corps de la note.
 * Une image jointe de la note est alors désignée par `attachment://<id>`,
 * quelle que soit l'adresse écrite dans le Markdown. Une image sans
 * correspondance garde son adresse, que le rendu continue de bloquer.
 */
export function withSummaryAttachmentImages(
  markdown: string,
  noteBody: string | null | undefined,
): string {
  if (!markdown || !noteBody) return markdown;
  const images: NoteImage[] = [];
  try {
    collectNoteImages(JSON.parse(noteBody), images);
  } catch {
    return markdown;
  }
  if (images.length === 0) return markdown;

  let next = 0;
  return markdown.replace(
    MARKDOWN_IMAGE,
    (token, rawAlt: string, title: string) => {
      const alt = unescapeMarkdown(rawAlt);
      const index = images.findIndex(
        (image, position) => position >= next && image.alt === alt,
      );
      if (index < 0) return token;
      next = index + 1;
      const { attachmentId } = images[index];
      return attachmentId
        ? `![${rawAlt}](${attachmentImageSrc(attachmentId)}${title})`
        : token;
    },
  );
}
