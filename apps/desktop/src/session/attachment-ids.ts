import { commands as fsSyncCommands } from "@syntheo/plugin-fs-sync";

import { getImageMimeType } from "~/ai/image-budget";

// Pièces jointes connues d'une session (issue 800). L'identifiant d'une image
// jointe est le nom du fichier dans `<session>/attachments/` (celui que
// renvoie `attachment_save`), jamais l'UUID de `session_attachments`. Seule une
// image dont l'identifiant est dans cette liste est gardée quand du Markdown
// redevient une note (`md2json` avec `attachmentIds`).

/** Image d'un corps ProseMirror, telle que la note l'enregistre. */
export type BodyImage = {
  alt: string;
  /** Adresse écrite dans la note (image `data:` générée), sinon `null`. */
  src: string | null;
  attachmentId: string | null;
  sharedAttachmentId: string | null;
  editorWidth: number | null;
};

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function collect(value: unknown, images: BodyImage[]): void {
  if (!value || typeof value !== "object") return;
  const node = value as JsonNode;
  if (node.type === "image") {
    const { alt, src, attachmentId, sharedAttachmentId, editorWidth } =
      node.attrs ?? {};
    images.push({
      alt: typeof alt === "string" ? alt : "",
      src: nonEmptyString(src),
      attachmentId: nonEmptyString(attachmentId),
      sharedAttachmentId: nonEmptyString(sharedAttachmentId),
      editorWidth:
        typeof editorWidth === "number" && Number.isFinite(editorWidth)
          ? editorWidth
          : null,
    });
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collect(child, images);
  }
}

/**
 * Images d'un corps de note, dans l'ordre du document. Un corps vide, au
 * format Markdown hérité ou illisible n'en a aucune.
 */
export function bodyImages(body: string | null | undefined): BodyImage[] {
  if (!body) return [];
  const images: BodyImage[] = [];
  try {
    collect(JSON.parse(body), images);
  } catch {
    return [];
  }
  return images;
}

/** Identifiant affiché d'une image : partagé d'abord, comme la note. */
export function bodyImageId(image: BodyImage): string | null {
  return image.sharedAttachmentId ?? image.attachmentId;
}

/**
 * Identifiants des images jointes du dossier de la session. Un autre fichier
 * de `attachments/` (un PDF, par exemple) n'est pas une image : l'écrire dans
 * une note donnerait une image cassée. Seuls les formats que l'éditeur accepte
 * (table de `image-budget.ts`, casse ignorée) sont retenus. Une liste en
 * échec est journalisée, sans exception.
 */
export async function listSessionImageAttachmentIds(
  sessionId: string,
): Promise<string[]> {
  try {
    const result = await fsSyncCommands.attachmentList(sessionId);
    if (result.status === "ok") {
      return result.data
        .filter((attachment) => getImageMimeType(attachment.extension))
        .map((attachment) => attachment.attachmentId);
    }
    console.warn("[session] failed to list attachments", result.error);
  } catch (error) {
    console.warn("[session] failed to list attachments", error);
  }
  return [];
}

/**
 * Identifiants connus : ceux du dossier, réunis avec ceux que le corps actuel
 * désigne déjà. La liste du disque peut échouer ou manquer un fichier à cet
 * instant : une image déjà dans la note reste alors connue, sans quoi
 * l'appliquer la réduirait à son texte alternatif, sans retour possible.
 */
export function knownAttachmentIds(
  currentBody: string | null | undefined,
  listed: Iterable<string>,
): Set<string> {
  const ids = new Set<string>();
  for (const image of bodyImages(currentBody)) {
    if (image.attachmentId) ids.add(image.attachmentId);
    if (image.sharedAttachmentId) ids.add(image.sharedAttachmentId);
  }
  for (const id of listed) ids.add(id);
  return ids;
}

/** Identifiants connus d'une session (dossier et corps actuel). */
export async function loadKnownAttachmentIds(
  sessionId: string,
  currentBody: string | null | undefined,
): Promise<Set<string>> {
  return knownAttachmentIds(
    currentBody,
    await listSessionImageAttachmentIds(sessionId),
  );
}
