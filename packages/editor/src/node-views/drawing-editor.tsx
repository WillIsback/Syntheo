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
  /** Réédition par double clic ; absente dans la synthèse. */
  edit?: DrawingEditor;
  /** Légende traduite sous l'image d'un dessin. */
  caption: string;
  /**
   * Couche vivante (spec Dessin § 9.10) : le croquis redessiné depuis sa
   * scène aux couleurs du thème, à la place du PNG. Elle appelle
   * `onReady(true)` une fois dessinée : le PNG est alors caché. Tant que la
   * scène n'est pas lue, ou si elle est illisible, elle ne rend rien et le
   * PNG clair reste visible.
   */
  Live?: ComponentType<{
    sceneId: string;
    onReady: (ready: boolean) => void;
  }>;
  /**
   * Couche vivante d'un schéma mis au propre (issue 758), même contrat que
   * `Live`, pour une image qui porte `diagramSceneId`.
   */
  Diagram?: ComponentType<{
    sceneId: string;
    onReady: (ready: boolean) => void;
  }>;
  /**
   * Pied de figure sous chaque image (synthèse) : il lit les attributs du
   * nœud et ne rend rien pour une image ordinaire. `update` modifie le nœud
   * par une transaction, annulable par Ctrl Z. `showAlternate` montre une
   * autre image à la place de celle du nœud, zoomable (issue 973), ou
   * revient à l'image du nœud avec `null`.
   */
  Footer?: ComponentType<{
    attrs: Record<string, unknown>;
    update: (
      attrs: Record<string, unknown>,
      options?: { history?: boolean },
    ) => void;
    showAlternate: (view: { src: string; alt: string } | null) => void;
    /**
     * Compteur des doubles clics sur le schéma (issue 983) : chaque hausse
     * demande l'édition directe.
     */
    editRequest?: number;
    /** Cache l'image du nœud tant que le pied de figure l'édite sur place. */
    hideImage?: (hidden: boolean) => void;
  }>;
  /**
   * Actions sur l'image d'un croquis ou d'un schéma (spec Dessin § 11.4 :
   * copier, enregistrer), posées sur l'image. `visible` : pointeur dessus ou
   * nœud sélectionné ; le composant peut rester affiché tant que son menu
   * est ouvert.
   */
  Actions?: ComponentType<{
    attrs: Record<string, unknown>;
    visible: boolean;
  }>;
  labels?: DrawingEditingLabels;
};

/** Libellés traduits par l'application (le paquet n'a pas de catalogue). */
export type DrawingEditingLabels = {
  resizeLeft: string;
  resizeRight: string;
};

export const DrawingEditorContext = createContext<DrawingEditing | null>(null);

export function useDrawingEditor() {
  return useContext(DrawingEditorContext);
}
