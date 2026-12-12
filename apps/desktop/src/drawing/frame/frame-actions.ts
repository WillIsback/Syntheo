// Ouvrir le cadre de dessin : un dessin neuf au curseur (`/draw`, crayon de
// la capsule, Ctrl Maj D), ou la réédition d'une image (double clic). Une
// réédition dont la scène est illisible n'ouvre rien.
import type { EditorView } from "prosemirror-view";

import type { SketchScene } from "../sketch/scene";
import { drawingFrameKey, openDrawingTransaction } from "./frame-state";

function canOpen(view: EditorView) {
  // Le plugin absent (autre éditeur) ou un cadre déjà ouvert : rien.
  return (
    drawingFrameKey.get(view.state) !== undefined &&
    drawingFrameKey.getState(view.state) === null
  );
}

export function openDrawing(view: EditorView): boolean {
  if (!canOpen(view)) return false;
  view.dispatch(
    openDrawingTransaction(view.state, { id: crypto.randomUUID() }),
  );
  return true;
}

export async function editDrawing(
  view: EditorView,
  request: { pos: number; sceneId: string },
  load: (sceneId: string) => Promise<SketchScene | null>,
): Promise<boolean> {
  if (!canOpen(view)) return false;
  const scene = await load(request.sceneId);
  if (!scene || !canOpen(view)) return false;
  const node = view.state.doc.nodeAt(request.pos);
  if (
    node?.type.name !== "image" ||
    node.attrs.drawingSceneId !== request.sceneId
  ) {
    return false;
  }
  view.dispatch(
    openDrawingTransaction(view.state, {
      id: crypto.randomUUID(),
      pos: request.pos,
      replace: { sceneId: request.sceneId },
      initialScene: scene,
    }),
  );
  return true;
}
