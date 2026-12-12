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
