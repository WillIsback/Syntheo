import type { EditorView } from "prosemirror-view";

// Pose du schéma dans la synthèse (spec § 3.2) : l'image du croquis devient
// l'image du schéma (`attachmentId` du PNG rendu, `diagramSceneId`,
// `sketchAttachmentId`). Éditeur de la synthèse ouvert : une transaction,
// annulable par Ctrl Z, que l'éditeur enregistre lui-même. Fermé : une
// écriture conditionnée au corps lu, pour ne jamais écraser une modification.
import type { JSONContent } from "@syntheo/editor/markdown";
import { setFigureAttrs } from "@syntheo/editor/node-views";

import { drawingAlt } from "../frame/store";
import type { NoteSketch } from "./note-sketches";

import { applySessionContentCorrections } from "~/session/content-mutations";
import { loadSessionContentSnapshot } from "~/session/content-queries";

export type DiagramImageAttrs = {
  attachmentId: string;
  src: string | null;
  alt?: string;
  diagramSceneId: string;
  /** `null` : schéma tiré de la synthèse (« Illustrer »), sans croquis. */
  sketchAttachmentId: string | null;
  drawingSceneId: string | null;
};

const summaryViews = new Map<string, EditorView>();

/** Inscrit l'éditeur ouvert d'une synthèse (identité du document). */
export function registerSummaryView(enhancedNoteId: string, view: EditorView) {
  summaryViews.set(enhancedNoteId, view);
}

/** Éditeur ouvert de la synthèse, s'il y en a un. */
export function summaryViewOf(enhancedNoteId: string): EditorView | null {
  const view = summaryViews.get(enhancedNoteId);
  return view && !view.isDestroyed ? view : null;
}

export function unregisterSummaryView(
  enhancedNoteId: string,
  view: EditorView,
) {
  if (summaryViews.get(enhancedNoteId) === view) {
    summaryViews.delete(enhancedNoteId);
  }
}

/**
 * L'image à remplacer : le croquis lui-même, ou le schéma provisoire posé
 * pour lui (`replaces`, sa scène) ; jamais un schéma modifié entre-temps.
 */
function isSketchImage(
  attrs: Record<string, unknown> | undefined,
  sketchAttachmentId: string,
  replaces?: string,
) {
  if (replaces) {
    return (
      attrs?.sketchAttachmentId === sketchAttachmentId &&
      attrs.diagramSceneId === replaces
    );
  }
  return attrs?.attachmentId === sketchAttachmentId && !attrs.diagramSceneId;
}

/** Corps JSON où chaque image du croquis devient le schéma. */
export function replaceSketchImages(
  doc: JSONContent,
  sketchAttachmentId: string,
  attrs: DiagramImageAttrs,
  options: { replaces?: string } = {},
): { doc: JSONContent; changed: boolean } {
  let changed = false;
  const visit = (node: JSONContent): JSONContent => {
    if (
      node.type === "image" &&
      isSketchImage(node.attrs, sketchAttachmentId, options.replaces)
    ) {
      changed = true;
      return { ...node, attrs: { ...node.attrs, ...attrs } };
    }
    if (!node.content) return node;
    const content = node.content.map(visit);
    return content.some((child, i) => child !== node.content![i])
      ? { ...node, content }
      : node;
  };
  const next = visit(doc);
  return { doc: next, changed };
}

/**
 * Chaque image de la synthèse qui montre un croquis reçoit sa scène : elle
 * se dessine alors aux couleurs du thème, et « Régénérer » relit le croquis.
 */
export function withSketchScenes(
  doc: JSONContent,
  sketches: readonly NoteSketch[],
): JSONContent {
  const scenes = new Map(
    sketches.flatMap((s) => (s.attachmentId ? [[s.attachmentId, s]] : [])),
  );
  if (scenes.size === 0) return doc;
  const visit = (node: JSONContent): JSONContent => {
    const id = node.attrs?.attachmentId;
    if (node.type === "image" && typeof id === "string" && scenes.has(id)) {
      const sketch = scenes.get(id)!;
      // QA 0.10.0-17 (D-B1) : l'image du croquis a son texte de
      // remplacement, que Ctrl+Z retrouve en revenant au croquis.
      const alt = node.attrs?.alt ? {} : { alt: drawingAlt(sketch.scene) };
      const scene = node.attrs?.drawingSceneId
        ? {}
        : { drawingSceneId: sketch.sceneId };
      if (!("alt" in alt) && !("drawingSceneId" in scene)) return node;
      return { ...node, attrs: { ...node.attrs, ...scene, ...alt } };
    }
    return node.content ? { ...node, content: node.content.map(visit) } : node;
  };
  return visit(doc);
}

function placeInView(
  view: EditorView,
  sketchAttachmentId: string,
  attrs: DiagramImageAttrs,
  replaces?: string,
): boolean {
  const tr = view.state.tr;
  view.state.doc.descendants((node, pos) => {
    if (
      node.type.name === "image" &&
      isSketchImage(node.attrs, sketchAttachmentId, replaces)
    ) {
      // Pas ciblés, annulables (QA 0.10.0-16, L91) : un Ctrl Z remet le
      // croquis, et « Modifier le croquis » peut ensuite les rendre caducs.
      setFigureAttrs(tr, pos, attrs);
    }
  });
  if (!tr.docChanged) return false;
  // Le schéma final prend la place du provisoire hors historique : un seul
  // Ctrl Z ramène le croquis.
  view.dispatch(replaces ? tr.setMeta("addToHistory", false) : tr);
  return true;
}

/** `true` si le schéma a été posé ; `false` : le croquis n'y est plus. */
export async function placeDiagram(input: {
  sessionId: string;
  enhancedNoteId: string;
  sketchAttachmentId: string;
  attrs: DiagramImageAttrs;
  /** Scène du schéma provisoire que celui-ci remplace. */
  replaces?: string;
}): Promise<boolean> {
  const view = summaryViews.get(input.enhancedNoteId);
  if (view && !view.isDestroyed) {
    return placeInView(
      view,
      input.sketchAttachmentId,
      input.attrs,
      input.replaces,
    );
  }

  const snapshot = await loadSessionContentSnapshot(input.sessionId);
  const note = snapshot?.enhancedNotes.find(
    (candidate) => candidate.id === input.enhancedNoteId,
  );
  if (!note || note.contentFormat === "markdown") return false;
  let doc: JSONContent;
  try {
    doc = JSON.parse(note.content) as JSONContent;
  } catch {
    return false;
  }
  const next = replaceSketchImages(doc, input.sketchAttachmentId, input.attrs, {
    replaces: input.replaces,
  });
  if (!next.changed) return false;
  await applySessionContentCorrections({
    sessionId: input.sessionId,
    summaries: [
      {
        id: note.id,
        currentContent: note.content,
        currentContentFormat: note.contentFormat,
        nextContent: JSON.stringify(next.doc),
      },
    ],
    transcripts: [],
  });
  return true;
}
