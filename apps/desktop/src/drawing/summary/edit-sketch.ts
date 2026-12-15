// « Modifier le croquis » sous le schéma de la synthèse (choix de William,
// 2026-12-13 : sur place). Le croquis modifié est enregistré comme une
// réédition (nouveau PNG et nouvelle scène, l'ancien reste dans les pièces
// jointes, spec § 9.9), remplace l'ancien dans Mes notes, puis le schéma est
// refait à partir de lui. Le pied de figure pose le résultat hors de
// l'historique (option B de William) : Ctrl Z ne le défait pas, « Revenir
// au croquis précédent » le fait.
import type { LanguageModel } from "ai";

import type { SceneEdits } from "../diagram/edit-scene";
import type { DiagramStyle } from "../diagram/scene";
import type { DrawingImageAttrs } from "../frame/frame-state";
import { saveDrawing } from "../frame/store";
import type { SketchScene } from "../sketch/scene";
import {
  type FigureContext,
  regenerateDiagram,
  type SketchRef,
} from "./figure-actions";
import type { DiagramImageAttrs } from "./place-diagram";

type DocNode = {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
};

/**
 * Note (JSON de l'éditeur) où chaque image de l'ancien croquis devient le
 * nouveau ; `null` si rien n'a changé ou si la note est illisible.
 */
export function replaceSketchInDocument(
  json: string,
  oldAttachmentId: string,
  next: DrawingImageAttrs,
): string | null {
  let doc: DocNode;
  try {
    doc = JSON.parse(json) as DocNode;
  } catch {
    return null;
  }
  let replaced = 0;
  const visit = (node: DocNode): DocNode => {
    if (node.type === "image" && node.attrs?.attachmentId === oldAttachmentId) {
      replaced++;
      return { ...node, attrs: { ...node.attrs, ...next } };
    }
    return node.content ? { ...node, content: node.content.map(visit) } : node;
  };
  const result = visit(doc);
  return replaced ? JSON.stringify(result) : null;
}

export type EditedSketch = {
  /** Attributs à poser sur l'image du schéma. */
  attrs: (
    | DiagramImageAttrs
    | Pick<DiagramImageAttrs, "sketchAttachmentId" | "drawingSceneId">
  ) & { sketchAttachmentId: string };
  /** `false` : le schéma n'a pas pu être refait ; il reste, attaché au nouveau croquis. */
  regenerated: boolean;
};

export async function editSketchInSummary(
  context: FigureContext,
  input: {
    model: LanguageModel | null;
    old: SketchRef;
    scene: SketchScene;
    png: Uint8Array;
    forced: DiagramStyle | null;
    /** Retouches à la main du schéma remplacé (issue 983). */
    edits?: SceneEdits;
  },
  io: {
    /** Remplace l'ancien croquis par le nouveau dans Mes notes. */
    syncNotes: (
      oldAttachmentId: string,
      next: DrawingImageAttrs,
    ) => Promise<unknown>;
  },
): Promise<EditedSketch> {
  const saved = await saveDrawing(context.deps, context.sessionId, {
    png: input.png,
    scene: input.scene,
  });
  try {
    await io.syncNotes(input.old.attachmentId, saved);
  } catch (error) {
    console.warn("[drawing] notes not updated with the edited sketch", error);
  }
  const sketch = {
    attachmentId: saved.attachmentId,
    sceneId: saved.drawingSceneId,
  };
  const next = input.model
    ? await regenerateDiagram(context, {
        model: input.model,
        sketch,
        forced: input.forced,
        ...(input.edits ? { edits: input.edits } : {}),
      })
    : null;
  if (next) {
    return {
      attrs: { ...next, sketchAttachmentId: saved.attachmentId },
      regenerated: true,
    };
  }
  return {
    attrs: {
      sketchAttachmentId: saved.attachmentId,
      drawingSceneId: saved.drawingSceneId,
    },
    regenerated: false,
  };
}
