// État du cadre de dessin dans une note (issue 755). Le cadre n'est pas un
// nœud du document : c'est une décoration, donc rien n'est enregistré tant
// que le dessin n'est pas terminé. Terminer insère (ou remplace) l'image en
// une seule transaction : toute la séance compte pour une étape d'historique.
import type { ResolvedPos } from "prosemirror-model";
import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import type { DecorationSet } from "prosemirror-view";

import type { SketchScene } from "../sketch/scene";

export type DrawingFrame = {
  id: string;
  /** Position d'insertion, ou position de l'image rééditée. */
  pos: number;
  replace: { sceneId: string } | null;
  /** Scène relue d'un dessin réédité, `null` pour un dessin neuf. */
  initialScene: SketchScene | null;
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

/**
 * Après le bloc de premier niveau qui contient le curseur ; avant lui si
 * c'est une ligne vide (le dessin prend sa place, la ligne reste dessous).
 */
export function frameInsertPos(state: EditorState): number {
  return insertPosAt(state.selection.$from);
}

function insertPosAt($from: ResolvedPos): number {
  if ($from.depth === 0) return $from.pos;
  const block = $from.node(1);
  if (block.isTextblock && block.content.size === 0) return $from.before(1);
  return $from.after(1);
}

/** Retire un « / » seul juste avant le curseur, en début de ligne ou après un blanc. */
function removeBareSlash(tr: Transaction) {
  const { selection } = tr;
  if (!selection.empty) return;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parentOffset < 1) return;
  const before = $from.parent.textBetween(
    Math.max(0, $from.parentOffset - 2),
    $from.parentOffset,
    undefined,
    "\ufffc",
  );
  if (!before.endsWith("/")) return;
  if (before.length === 2 && !/\s/.test(before[0]!)) return;
  tr.delete($from.pos - 1, $from.pos);
}

export function openDrawingTransaction(
  state: EditorState,
  input: {
    id: string;
    pos?: number;
    replace?: { sceneId: string };
    initialScene?: SketchScene | null;
  },
): Transaction {
  const tr = state.tr;
  // QA 0.10.0-13 : « / » tapé, menu ouvert, puis Ctrl Maj D. Le « / » seul
  // d'une commande abandonnée par le raccourci est retiré.
  if (input.pos == null && !input.replace) removeBareSlash(tr);
  const frame: DrawingFrame = {
    id: input.id,
    pos: input.pos ?? insertPosAt(tr.selection.$from),
    replace: input.replace ?? null,
    initialScene: input.initialScene ?? null,
  };
  tr.setMeta(drawingFrameKey, { open: frame } satisfies Meta);
  // L'image rééditée est masquée : le curseur passe après elle, pour que
  // la barre de mise en forme ne flotte pas sur une sélection invisible.
  const replaced = frame.replace ? state.doc.nodeAt(frame.pos) : null;
  if (replaced) {
    tr.setSelection(
      TextSelection.near(tr.doc.resolve(frame.pos + replaced.nodeSize)),
    );
  }
  return tr;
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
