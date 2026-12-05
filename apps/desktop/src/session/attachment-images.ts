import {
  type AttachmentInfo,
  commands as fsSyncCommands,
} from "@syntheo/plugin-fs-sync";

import {
  type EnhanceImageContext,
  MAX_SOURCE_IMAGE_BYTES,
  bytesToBase64,
  getImageMimeType,
} from "~/ai/image-budget";

/**
 * Image jointe d'une session lue depuis le disque : formats de la liste
 * blanche (`getImageMimeType`, par extension) et 8 Mo au plus
 * (`MAX_SOURCE_IMAGE_BYTES`), sinon `null`. Lecteur de la synthèse (issue 804),
 * déplacé tel quel depuis enhance-images.ts pour servir aussi au bouton
 * « Copier » (issue 807).
 *
 * `quiet` : aucune ligne de journal sur un échec de lecture. Le bouton
 * « Copier » n'écrit qu'une ligne par copie, et l'erreur de fs-sync porte le
 * texte Rust (identifiant, chemin).
 */
export async function readImageAttachment(
  sessionId: string,
  attachment: AttachmentInfo,
  { quiet = false }: { quiet?: boolean } = {},
): Promise<EnhanceImageContext | null> {
  const mimeType = getImageMimeType(attachment.extension);
  if (!mimeType) {
    return null;
  }

  const readResult = await fsSyncCommands.attachmentRead(
    sessionId,
    attachment.attachmentId,
  );
  if (readResult.status === "error") {
    if (!quiet)
      console.warn(
        "[enhance] failed to read image attachment",
        readResult.error,
      );
    return null;
  }

  if (readResult.data.length > MAX_SOURCE_IMAGE_BYTES) {
    return null;
  }

  return {
    base64: bytesToBase64(readResult.data),
    mimeType,
    filename: attachment.attachmentId,
    attachmentId: attachment.attachmentId,
  };
}
