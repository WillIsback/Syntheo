import { drawingTargetFor } from "../frame/drawing-targets";
// Remplace l'ancien croquis par le nouveau dans Mes notes, après « Modifier
// le croquis » dans la synthèse. Notes ouvertes : une transaction dans leur
// éditeur ; sinon, la note enregistrée est réécrite.
import type { DrawingImageAttrs } from "../frame/frame-state";
import { replaceSketchInDocument } from "./edit-sketch";

import { liveQueryClient } from "~/db";
import { updateSession } from "~/session/queries/sessions";

export async function syncSketchInNotes(
  sessionId: string,
  oldAttachmentId: string,
  next: DrawingImageAttrs,
): Promise<void> {
  const view = drawingTargetFor(sessionId);
  if (view) {
    let tr = view.state.tr;
    view.state.doc.descendants((node, pos) => {
      if (
        node.type.name === "image" &&
        node.attrs.attachmentId === oldAttachmentId
      ) {
        tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
      }
    });
    if (tr.docChanged) view.dispatch(tr);
    return;
  }
  const rows = await liveQueryClient.execute<{ body: string | null }>(
    `
      SELECT body
      FROM session_documents
      WHERE session_id = ?
        AND kind = 'note'
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [sessionId],
  );
  const body = rows[0]?.body;
  if (!body) return;
  const json = replaceSketchInDocument(body, oldAttachmentId, next);
  if (json) await updateSession(sessionId, { raw_md: json });
}
