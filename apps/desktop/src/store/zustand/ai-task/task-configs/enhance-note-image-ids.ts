import {
  type AttachmentInfo,
  commands as fsSyncCommands,
} from "@syntheo/plugin-fs-sync";

import {
  type ImageReference,
  getPathFilename,
} from "./enhance-image-references";

import { getImageMimeType } from "~/ai/image-budget";

/**
 * Identifiants des images que la synthèse doit contenir (issue 804), dans
 * l'ordre d'apparition dans le mémo du transcript puis dans la note : celles
 * qu'elle ne replace pas sont ajoutées à sa fin (`appendTrailingImages`).
 *
 * - Toute image envoyée au modèle avec une pièce jointe (`sentIds`, ordre de
 *   `imageContext`, mémo compris), à sa première référence.
 * - Toute image de la note restée hors de la requête (plafond, budget,
 *   modèle qui ne lit pas les images), à sa première référence dans la
 *   note, si c'est une pièce jointe image connue de la session. Une image du
 *   seul mémo du transcript qui n'a pas été envoyée n'en fait pas partie.
 *
 * Aucune lecture d'octets : la liste des pièces jointes de la session suffit,
 * lue seulement si une image de la note n'a pas été envoyée. Liste illisible :
 * seules les images envoyées restent. Une image en `data:` n'est retenue que
 * si son identifiant est dans cette liste (même règle qu'à l'envoi).
 * Ces identifiants ne partent jamais chez le fournisseur.
 */
export async function noteImageAttachmentIds(
  sessionId: string,
  memoReferences: ImageReference[],
  noteReferences: ImageReference[],
  sentIds: ReadonlyArray<string | null | undefined>,
): Promise<string[]> {
  const sent = [
    ...new Set(
      sentIds.filter(
        (id): id is string => typeof id === "string" && id.length > 0,
      ),
    ),
  ];
  const sentSet = new Set(sent);
  // Une référence par nom de fichier compte comme envoyée quand ce nom est
  // l'identifiant d'une image envoyée.
  const unsentNoteImage = noteReferences.some((ref) => {
    const id = ref.dataUrl
      ? ref.attachmentId
      : ref.attachmentId || ref.filename;
    return id && !sentSet.has(id);
  });
  if (!unsentNoteImage) return sent;

  const attachments = await listAttachments(sessionId);
  if (!attachments) return sent;
  const byId = new Map(
    attachments.map((attachment) => [attachment.attachmentId, attachment]),
  );
  const byFilename = new Map(
    attachments.map((attachment) => [
      getPathFilename(attachment.path) || attachment.attachmentId,
      attachment,
    ]),
  );
  // Même rapprochement qu'à l'envoi (`collectEnhanceImages`).
  const resolve = (ref: ImageReference): AttachmentInfo | undefined => {
    if (ref.dataUrl) {
      return ref.attachmentId ? byId.get(ref.attachmentId) : undefined;
    }
    return (
      (ref.attachmentId ? byId.get(ref.attachmentId) : undefined) ??
      (ref.filename ? byId.get(ref.filename) : undefined) ??
      (ref.filename ? byFilename.get(ref.filename) : undefined)
    );
  };

  const ordered: string[] = [];
  const kept = new Set<string>();
  const references = [
    ...memoReferences.map((ref) => ({ ref, inNote: false })),
    ...noteReferences.map((ref) => ({ ref, inNote: true })),
  ];
  for (const { ref, inNote } of references) {
    const attachment = resolve(ref);
    if (!attachment || kept.has(attachment.attachmentId)) continue;
    const id = attachment.attachmentId;
    if (
      sentSet.has(id) ||
      (inNote && getImageMimeType(attachment.extension) !== null)
    ) {
      kept.add(id);
      ordered.push(id);
    }
  }
  // Liste changée entre l'envoi et cette lecture : une image envoyée reste.
  for (const id of sent) {
    if (!kept.has(id)) ordered.push(id);
  }
  return ordered;
}

async function listAttachments(
  sessionId: string,
): Promise<AttachmentInfo[] | null> {
  try {
    const result = await fsSyncCommands.attachmentList(sessionId);
    if (result.status === "ok") return result.data;
    console.warn("[enhance] failed to list image attachments", result.error);
  } catch (error) {
    console.warn("[enhance] failed to list image attachments", error);
  }
  return null;
}
