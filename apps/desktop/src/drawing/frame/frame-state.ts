// État du cadre de dessin dans une note (issue 755). Le cadre n'est pas un
// nœud du document : c'est une décoration, donc rien n'est enregistré tant
// que le dessin n'est pas terminé. Terminer insère (ou remplace) l'image en
// une seule transaction : toute la séance compte pour une étape d'historique.
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Transaction,
} from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";

export type DrawingFrame = {
  id: string;
  /** Position d'insertion, ou position de l'image rééditée. */
  pos: number;
  replace: { sceneId: string } | null;
};

type Meta = { open: DrawingFrame } | { close: true };

export const drawingFrameKey = new PluginKey<DrawingFrame | null>(
  "drawingFrame",
);

export type DrawingImageAttrs = {
  src: string;
  attachmentId: string;
  drawingSceneId: string;
  alt: string;
};

function replacedImageStillThere(state: EditorState, frame: DrawingFrame) {
  const node = state.doc.nodeAt(frame.pos);
  return (
    node?.type.name === "image" &&
    node.attrs.drawingSceneId === frame.replace?.sceneId
  );
}

export function drawingFrameStatePlugin(
  decorations?: (state: EditorState) => DecorationSet | null,
) {
  return new Plugin<DrawingFrame | null>({
    key: drawingFrameKey,
    state: {
      init: () => null,
      apply(tr, frame, _old, next) {
        const meta = tr.getMeta(drawingFrameKey) as Meta | undefined;
        if (meta && "close" in meta) return null;
        if (meta && "open" in meta) return frame ?? meta.open;
        if (!frame || !tr.docChanged) return frame;
        const mapped = tr.mapping.mapResult(frame.pos, frame.replace ? 1 : -1);
        if (frame.replace) {
          const moved = { ...frame, pos: mapped.pos };
          return !mapped.deleted && replacedImageStillThere(next, moved)
            ? moved
            : null;
        }
        return { ...frame, pos: mapped.pos };
      },
    },
    props: decorations ? { decorations: (state) => decorations(state) } : {},
  });
}

/** Après le bloc de premier niveau qui contient le curseur. */
export function frameInsertPos(state: EditorState): number {
  const { $from } = state.selection;
  return $from.depth === 0 ? $from.pos : $from.after(1);
}

export function openDrawingTransaction(
  state: EditorState,
  input: { id: string; pos?: number; replace?: { sceneId: string } },
): Transaction {
  const frame: DrawingFrame = {
    id: input.id,
    pos: input.pos ?? frameInsertPos(state),
    replace: input.replace ?? null,
  };
  return state.tr.setMeta(drawingFrameKey, { open: frame } satisfies Meta);
}

export function closeDrawingTransaction(state: EditorState): Transaction {
  return state.tr.setMeta(drawingFrameKey, { close: true } satisfies Meta);
}

export function finishDrawingTransaction(
  state: EditorState,
  attrs: DrawingImageAttrs,
): Transaction | null {
  const frame = drawingFrameKey.getState(state);
  if (!frame) return null;
  const imageType = state.schema.nodes.image;
  if (!imageType) return null;
  const tr = state.tr.setMeta(drawingFrameKey, { close: true } satisfies Meta);
  if (frame.replace) {
    if (!replacedImageStillThere(state, frame)) return null;
    const old = state.doc.nodeAt(frame.pos)!;
    tr.setNodeMarkup(frame.pos, undefined, {
      ...old.attrs,
      ...attrs,
      sharedAttachmentId: null,
    });
  } else {
    tr.insert(frame.pos, imageType.create(attrs));
  }
  return tr.scrollIntoView();
}
