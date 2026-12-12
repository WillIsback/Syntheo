// Plugin du cadre de dessin, à passer dans `extraPlugins` de l'éditeur de
// note : la décoration porte la surface ; l'image rééditée est masquée
// pendant la séance.
import { widget } from "@handlewithcare/react-prosemirror";
import { Decoration, DecorationSet } from "prosemirror-view";

import { drawingFrameKey, drawingFrameStatePlugin } from "./frame-state";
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
