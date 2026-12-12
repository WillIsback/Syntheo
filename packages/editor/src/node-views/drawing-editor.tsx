import type { EditorView } from "prosemirror-view";
import { type ComponentType, createContext, useContext } from "react";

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
  /**
   * Couche vivante (spec Dessin § 9.10) : le croquis redessiné depuis sa
   * scène aux couleurs du thème, posé sur le PNG. Elle ne rend rien tant
   * que la scène n'est pas lue, ou si elle est illisible : le PNG clair,
   * dessous, reste alors visible.
   */
  Live?: ComponentType<{ sceneId: string }>;
};

export const DrawingEditorContext = createContext<DrawingEditing | null>(null);

export function useDrawingEditor() {
  return useContext(DrawingEditorContext);
}
