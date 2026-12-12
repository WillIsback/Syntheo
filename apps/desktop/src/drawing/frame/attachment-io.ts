// Lecture d'une pièce jointe de la session (scène d'un dessin ou d'un
// schéma), hors de React : la synthèse s'en sert comme l'éditeur.
import { commands as fsSyncCommands } from "@syntheo/plugin-fs-sync";

export async function readAttachmentBytes(
  sessionId: string,
  attachmentId: string,
): Promise<Uint8Array> {
  const result = await fsSyncCommands.attachmentRead(sessionId, attachmentId);
  if (result.status === "error") throw new Error(result.error);
  return new Uint8Array(result.data);
}

/** Date d'enregistrement (ms) de chaque pièce jointe de la session. */
export async function listAttachmentDates(
  sessionId: string,
): Promise<Map<string, number>> {
  const result = await fsSyncCommands.attachmentList(sessionId);
  if (result.status === "error") return new Map();
  return new Map(
    result.data.flatMap((attachment) => {
      const at = Date.parse(attachment.modifiedAt);
      return Number.isFinite(at)
        ? [[attachment.attachmentId, at] as const]
        : [];
    }),
  );
}
