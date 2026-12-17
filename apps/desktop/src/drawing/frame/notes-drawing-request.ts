// Dessiner depuis une synthèse déjà générée (retour de l'alpha 0.10.0-1,
// issue 756) : le croquis reste la matière première des notes. Depuis la
// synthèse, « / Dessin » et Ctrl Maj D passent sur « Mes notes » et y
// ouvrent le cadre au bout des notes ; « Régénérer » refait ensuite la
// synthèse avec le croquis.
//
// - La synthèse affichée s'abonne aux demandes de sa session et bascule sur
//   « Mes notes » ; sans abonné, la demande est refusée et rien n'attend.
// - L'éditeur des notes, monté après la bascule, ouvre le cadre demandé, une
//   seule fois.
import type { EditorView } from "prosemirror-view";

import { openDrawingAtEnd } from "./frame-actions";

const listeners = new Map<string, Set<() => void>>();
const pending = new Set<string>();

/** Demande un dessin dans les notes ; `false` si aucune synthèse ne l'a reçue. */
export function requestDrawingInNotes(sessionId: string): boolean {
  const subscribers = listeners.get(sessionId);
  if (!subscribers?.size) return false;
  pending.add(sessionId);
  for (const listener of [...subscribers]) listener();
  return true;
}

export function onDrawingInNotesRequest(
  sessionId: string,
  listener: () => void,
): () => void {
  const subscribers = listeners.get(sessionId) ?? new Set();
  subscribers.add(listener);
  listeners.set(sessionId, subscribers);
  return () => {
    subscribers.delete(listener);
    if (subscribers.size === 0) listeners.delete(sessionId);
  };
}

/** Ouvre le cadre demandé au bout des notes de `view`, une seule fois. */
export function openPendingDrawing(
  sessionId: string,
  view: EditorView,
): boolean {
  if (!pending.has(sessionId)) return false;
  pending.delete(sessionId);
  return openDrawingAtEnd(view);
}
