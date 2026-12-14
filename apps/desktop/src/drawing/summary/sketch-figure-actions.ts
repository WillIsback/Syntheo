// Actions du pied d'un croquis mis au propre (spec § 2.3) : Régénérer,
// Style et Type, Garder le croquis seul, Modifier le croquis, Revenir au
// croquis précédent. Fermetures sur le rendu courant du pied de figure.
import type { DiagramType } from "../describe/diagram-schema";
import type { DiagramStyle } from "../diagram/scene";
import { drawingAlt, loadDrawingScene } from "../frame/store";
import type { SketchScene } from "../sketch/scene";
import { setCleanupState } from "./cleanup-status";
import type { DiagramFile } from "./diagram-file";
import { editSketchInSummary } from "./edit-sketch";
import {
  type FigureContext,
  regenerateDiagram,
  relayoutDiagram,
} from "./figure-actions";
import { syncSketchInNotes } from "./note-sync";
import {
  forgetPreviousSketch,
  pickFigureAttrs,
  previousSketchFor,
  rememberPreviousSketch,
} from "./previous-sketch";
import {
  type Projection,
  projectAdditions,
  withDeclined,
} from "./project-additions";

import type { useLanguageModel } from "~/ai/hooks";

/** Scène ouverte par « Modifier le croquis », avec les ajouts du schéma. */
export type SketchEditing = {
  original: SketchScene;
  projection: Projection;
};

export function sketchFigureActions({
  context,
  attrs,
  update,
  sketch,
  diagramSceneId,
  file,
  model,
  busy,
  setBusy,
  editing,
  setEditing,
  drawingLabel,
}: {
  context: FigureContext;
  attrs: Record<string, unknown>;
  update: (
    attrs: Record<string, unknown>,
    options?: { history?: boolean },
  ) => void;
  sketch: { attachmentId: string; sceneId: string | null };
  diagramSceneId: string | null;
  file: DiagramFile | null;
  model: ReturnType<typeof useLanguageModel>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  editing: SketchEditing | null;
  setEditing: (editing: SketchEditing | null) => void;
  /** « Dessin », traduit : début du texte alternatif du croquis. */
  drawingLabel: string;
}) {
  const sketchAttachmentId = sketch.attachmentId;

  async function regenerate(instruction?: string) {
    if (!model || !sketch.sceneId || !sketchAttachmentId) return;
    setCleanupState(context.sessionId, sketchAttachmentId, "pending");
    try {
      const next = await regenerateDiagram(context, {
        model,
        sketch: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
        forced: file?.scene.style ?? null,
        ...(instruction?.trim() ? { instruction: instruction.trim() } : {}),
        ...(file?.edits ? { edits: file.edits } : {}),
      });
      if (!next) {
        setCleanupState(context.sessionId, sketchAttachmentId, "failed");
        return;
      }
      update({ ...next });
      setCleanupState(context.sessionId, sketchAttachmentId, null);
    } catch (error) {
      console.warn("[drawing] regenerate failed", error);
      setCleanupState(context.sessionId, sketchAttachmentId, "failed");
    }
  }

  async function relayout(change: {
    style?: DiagramStyle;
    type?: DiagramType;
  }) {
    if (!diagramSceneId || busy) return;
    setBusy(true);
    try {
      const next = await relayoutDiagram(context, {
        diagramSceneId,
        sketch,
        ...change,
      });
      if (next) update({ ...next });
    } catch (error) {
      console.warn("[drawing] relayout failed", error);
    } finally {
      setBusy(false);
    }
  }

  // QA 0.10.0-13 : le croquis seul reprend son propre texte alternatif.
  async function keepSketch() {
    let scene: SketchScene | null = null;
    try {
      if (sketch.sceneId) {
        scene = await loadDrawingScene(
          context.deps,
          context.sessionId,
          sketch.sceneId,
        );
      }
    } catch {
      // Scène illisible : texte alternatif court.
    }
    update({
      attachmentId: sketchAttachmentId,
      src: null,
      diagramSceneId: null,
      sketchAttachmentId: null,
      alt: scene ? drawingAlt(drawingLabel, scene) : drawingLabel,
    });
  }

  async function startEdit() {
    if (!sketch.sceneId) return;
    const scene = await loadDrawingScene(
      context.deps,
      context.sessionId,
      sketch.sceneId,
    );
    if (!scene) return;
    const projection = file
      ? projectAdditions(scene, file.scene)
      : { scene, projected: {} };
    setEditing({ original: scene, projection });
  }

  async function finishEdit(edited: { scene: SketchScene; png: Uint8Array }) {
    const opened = editing;
    setEditing(null);
    const scene = opened
      ? withDeclined(edited.scene, opened.original, opened.projection.projected)
      : edited.scene;
    if (!sketchAttachmentId || !sketch.sceneId) return;
    setCleanupState(context.sessionId, sketchAttachmentId, "pending");
    const before = pickFigureAttrs(attrs);
    let notesBefore: Awaited<ReturnType<typeof syncSketchInNotes>> = null;
    try {
      const result = await editSketchInSummary(
        context,
        {
          model,
          old: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
          scene,
          png: edited.png,
          altPrefix: drawingLabel,
          forced: file?.scene.style ?? null,
          ...(file?.edits ? { edits: file.edits } : {}),
        },
        {
          syncNotes: async (old, next) => {
            notesBefore = await syncSketchInNotes(context.sessionId, old, next);
          },
        },
      );
      setCleanupState(context.sessionId, sketchAttachmentId, null);
      // Décision de William (QA 0.10.0-3) : hors de Ctrl Z, avec
      // « Revenir au croquis précédent » à la place.
      rememberPreviousSketch(
        context.sessionId,
        result.attrs.sketchAttachmentId,
        { summary: before, notes: notesBefore },
      );
      update({ ...result.attrs }, { history: false });
      if (!result.regenerated) {
        setCleanupState(
          context.sessionId,
          result.attrs.sketchAttachmentId,
          "failed",
        );
      }
    } catch (error) {
      console.warn("[drawing] sketch edit failed", error);
      setCleanupState(context.sessionId, sketchAttachmentId, "failed");
    }
  }

  function revert() {
    const previous = previousSketchFor(context.sessionId, sketchAttachmentId);
    if (!previous) return;
    forgetPreviousSketch(context.sessionId, sketchAttachmentId);
    update({ ...previous.summary }, { history: false });
    if (previous.notes) {
      void syncSketchInNotes(
        context.sessionId,
        sketchAttachmentId,
        previous.notes,
      ).catch((error: unknown) =>
        console.warn("[drawing] notes revert failed", error),
      );
    }
  }

  return { regenerate, relayout, keepSketch, startEdit, finishEdit, revert };
}
