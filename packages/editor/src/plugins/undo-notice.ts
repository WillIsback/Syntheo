// Issue 995 : un changement venu d'ailleurs (la suite du titre coupée par
// Entrée) entre dans l'historique de la note. Son auteur est prévenu quand
// ce pas est annulé, puis refait, pour défaire ou refaire sa part (le
// titre), qui n'est pas dans le document.
import { redoDepth, undoDepth } from "prosemirror-history";
import { Plugin, PluginKey, type Transaction } from "prosemirror-state";

export type UndoNotice = { onUndo: () => void; onRedo: () => void };

const undoNoticeKey = new PluginKey<UndoNotice | null>("undoNotice");

/** Marque la transaction : l'annulation de son pas d'historique préviendra `notice`. */
export function withUndoNotice(tr: Transaction, notice: UndoNotice) {
  return tr.setMeta(undoNoticeKey, notice);
}

export function undoNoticePlugin() {
  return new Plugin<UndoNotice | null>({
    key: undoNoticeKey,
    state: {
      init: () => null,
      apply: (tr, current) => {
        const next = tr.getMeta(undoNoticeKey) as UndoNotice | undefined;
        return next ?? current;
      },
    },
    view: () => {
      let watched: UndoNotice | null = null;
      // Profondeur d'annulation juste après le pas marqué.
      let depth = 0;
      let undone = false;
      let active = false;
      return {
        update: (view, prevState) => {
          const notice = undoNoticeKey.getState(view.state) ?? null;
          if (notice !== watched) {
            watched = notice;
            depth = undoDepth(view.state);
            undone = false;
            active = notice !== null;
            return;
          }
          if (!watched || !active) return;
          const before = undoDepth(prevState);
          const now = undoDepth(view.state);
          if (!undone && before === depth && now === depth - 1) {
            undone = true;
            watched.onUndo();
          } else if (undone && before === depth - 1 && now === depth) {
            undone = false;
            watched.onRedo();
          } else if (undone && redoDepth(view.state) === 0) {
            // Nouvelle saisie après l'annulation : plus de reprise possible.
            active = false;
          }
        },
      };
    },
  });
}
