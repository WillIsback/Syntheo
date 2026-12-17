import { drawingTargetFor } from "../frame/drawing-targets";
// Remplace l'ancien croquis par le nouveau dans Mes notes, après « Modifier
// le croquis » dans la synthèse. Notes ouvertes : une transaction dans leur
// éditeur, hors historique (décision de William : pas d'annulation entre la
// synthèse et les notes) ; sinon, la note enregistrée est réécrite. Renvoie
// les attributs du croquis remplacé, pour « Revenir au croquis précédent ».
import type { DrawingImageAttrs } from "../frame/frame-state";
import { replaceSketchInDocument } from "./edit-sketch";

import { liveQueryClient } from "~/db";
import { updateSession } from "~/session/queries/sessions";

export async function syncSketchInNotes(
  sessionId: string,
  oldAttachmentId: string,
  next: DrawingImageAttrs,
): Promise<DrawingImageAttrs | null> {
  const view = drawingTargetFor(sessionId);
  if (view) {
    let tr = view.state.tr;
    let previous: DrawingImageAttrs | null = null;
    view.state.doc.descendants((node, pos) => {
      if (
        node.type.name === "image" &&
        node.attrs.attachmentId === oldAttachmentId
      ) {
        previous ??= sketchAttrs(node.attrs);
        tr = tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...next });
      }
    });
    if (tr.docChanged) view.dispatch(tr.setMeta("addToHistory", false));
    return previous;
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
  if (!body) return null;
  const previous = findSketchInDocument(body, oldAttachmentId);
  const json = replaceSketchInDocument(body, oldAttachmentId, next);
  if (json) await updateSession(sessionId, { raw_md: json });
  return previous;
}

function sketchAttrs(attrs: Record<string, unknown>): DrawingImageAttrs {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    src: text(attrs.src),
    attachmentId: text(attrs.attachmentId),
    drawingSceneId: text(attrs.drawingSceneId),
    alt: text(attrs.alt),
  };
}

type DocNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
};

/** Attributs de la première image du croquis dans une note enregistrée. */
function findSketchInDocument(
  json: string,
  attachmentId: string,
): DrawingImageAttrs | null {
  let doc: DocNode;
  try {
    doc = JSON.parse(json) as DocNode;
  } catch {
    return null;
  }
  const visit = (node: DocNode): DrawingImageAttrs | null => {
    if (node.type === "image" && node.attrs?.attachmentId === attachmentId) {
      return sketchAttrs(node.attrs);
    }
    for (const child of node.content ?? []) {
      const found = visit(child);
      if (found) return found;
    }
    return null;
  };
  return visit(doc);
}
