import type { EditorView } from "prosemirror-view";
import { createContext, useContext } from "react";

// Réédition d'un dessin (issue 755) : l'application fournit l'ouverture du
// cadre de dessin ; le double clic sur une image qui porte `drawingSceneId`
// l'appelle avec la position du nœud dans le document.
export type DrawingEditRequest = { pos: number; sceneId: string };
export type DrawingEditor = (
  view: EditorView,
  request: DrawingEditRequest,
) => void;

export type DrawingEditing = {
  edit: DrawingEditor;
  /** Légende traduite sous l'image d'un dessin. */
  caption: string;
};

export const DrawingEditorContext = createContext<DrawingEditing | null>(null);

export function useDrawingEditor() {
  return useContext(DrawingEditorContext);
}
