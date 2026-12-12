// Plugin du cadre de dessin, à passer dans `extraPlugins` de l'éditeur de
// note : la décoration porte la surface ; l'image rééditée est masquée
// pendant la séance.
import { widget } from "@handlewithcare/react-prosemirror";
import type { EditorView } from "prosemirror-view";
import { Decoration, DecorationSet } from "prosemirror-view";

import {
  drawingFrameKey,
  drawingFrameStatePlugin,
  openDrawingTransaction,
} from "./frame-state";
import { DrawingFrameWidget } from "./frame-widget";

export function drawingFramePlugin() {
  return drawingFrameStatePlugin((state) => {
    const frame = drawingFrameKey.getState(state);
    if (!frame) return null;
    const decorations = [
      widget(frame.pos, DrawingFrameWidget, {
        key: `drawing-frame-${frame.id}`,
        side: -1,
        stopEvent: () => true,
        ignoreSelection: true,
      }),
    ];
    const replaced = frame.replace ? state.doc.nodeAt(frame.pos) : null;
    if (replaced) {
      decorations.push(
        Decoration.node(frame.pos, frame.pos + replaced.nodeSize, {
          class: "hidden",
        }),
      );
    }
    return DecorationSet.create(state.doc, decorations);
  });
}

/** Ouvre un cadre de dessin au curseur (`/draw`, capsule, Ctrl Maj D). */
export function openDrawing(view: EditorView) {
  view.dispatch(
    openDrawingTransaction(view.state, { id: crypto.randomUUID() }),
  );
}

/** Rééditer le dessin d'une image (double clic). */
export function editDrawing(
  view: EditorView,
  request: { pos: number; sceneId: string },
) {
  view.dispatch(
    openDrawingTransaction(view.state, {
      id: crypto.randomUUID(),
      pos: request.pos,
      replace: { sceneId: request.sceneId },
    }),
  );
}
