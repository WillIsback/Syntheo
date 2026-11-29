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
    console.error("[session] failed to read a summary body", error);
    return "";
  }
}

// Image restée sans adresse après `withAttachmentImageSources` (ni pièce
// jointe, ni `src`) : json2md l'écrirait « ![alt]() ». Elle est réduite à son
// texte alternatif, ou retirée s'il est vide (issue 807). Une image à la racine
// du document garde un paragraphe autour de son texte.
function withoutEmptyImages(value: unknown, atRoot: boolean): unknown[] {
  if (!value || typeof value !== "object") return [value];
  const node = value as JsonNode;
  if (node.type === "image") {
    const src = node.attrs?.src;
    if (typeof src === "string" && src.length > 0) return [node];
    const alt = node.attrs?.alt;
    if (typeof alt !== "string" || alt.length === 0) return [];
    const text = { type: "text", text: alt };
    return [atRoot ? { type: "paragraph", content: [text] } : text];
  }
  if (!Array.isArray(node.content)) return [node];
  const isDoc = node.type === "doc";
  return [
    {
      ...node,
      content: node.content.flatMap((child) =>
        withoutEmptyImages(child, isDoc),
      ),
    },
  ];
}

// Image sans adresse dans un contenu resté en Markdown (`![alt]()`,
// `![alt](<>)`, avec ou sans titre) : réduite à son texte alternatif, comme
// pour un document JSON (issue 807).
const EMPTY_MARKDOWN_IMAGE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(?:<\s*>)?(?:\s*(?:"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'))?\s*\)/g;

function withoutEmptyMarkdownImages(markdown: string): string {
  return markdown.replace(EMPTY_MARKDOWN_IMAGE, (_match, alt: string) =>
    unescapeMarkdown(alt),
  );
}

/**
 * Markdown d'un contenu de note (mémo ou synthèse) pour les sorties texte :
 * export Markdown, texte, Org et PDF (issue 807). Comme `summaryBodyToMarkdown`,
 * une image jointe y est désignée par `attachment://<id>` ; une image sans
 * adresse ni pièce jointe devient son texte alternatif, jamais « ![]() ».
 * Un contenu qui n'est pas du JSON (mémo resté en Markdown) est rendu tel
 * quel, sauf ses images sans adresse, réduites à leur texte alternatif ; il
 * donnait auparavant une chaîne vide.
 *
 * Hors périmètre : le nœud `fileAttachment` (même pour une image) reste un lien
 * vers sa pièce jointe, avec sa propre règle d'identifiant.
 */
export function noteContentToPortableMarkdown(
  content: string | null | undefined,
): string {
  if (!content) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return withoutEmptyMarkdownImages(content);
  }
  // `null` enregistré n'est pas un texte. Un texte qui se lit aussi comme du
  // JSON (« 42 », « true ») n'est pas un document : il est rendu tel quel.
  if (parsed === null) return "";
  if (typeof parsed !== "object") return content;
  const [doc] = withoutEmptyImages(withAttachmentImageSources(parsed), false);
  return json2md(doc as Parameters<typeof json2md>[0]);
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
