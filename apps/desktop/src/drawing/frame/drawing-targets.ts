// Éditeurs de note où l'on peut dessiner, par session : la capsule et
// Ctrl Maj D (issue 756) ouvrent le dessin dans le dernier inscrit.
import type { EditorView } from "prosemirror-view";

const targets = new Map<string, EditorView[]>();

export function registerDrawingTarget(sessionId: string, view: EditorView) {
  const views = (targets.get(sessionId) ?? []).filter((v) => v !== view);
  targets.set(sessionId, [...views, view]);
}

export function unregisterDrawingTarget(sessionId: string, view: EditorView) {
  const views = targets.get(sessionId)?.filter((v) => v !== view) ?? [];
  if (views.length) targets.set(sessionId, views);
  else targets.delete(sessionId);
}

export function drawingTargetFor(sessionId: string): EditorView | null {
  const views = targets.get(sessionId);
  return views?.[views.length - 1] ?? null;
}
