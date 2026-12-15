// Ctrl+Z et Ctrl+Maj+Z qui ont toujours un effet (QA 0.10.0-22 et -23,
// D-W3). Un pas hors historique sur une figure (« Modifier le croquis »,
// « Revenir au croquis précédent ») remplace le nœud : les pas plus anciens
// de cette image deviennent caducs (option B de William, figure-attrs.ts).
// ProseMirror les dépile quand même, un par Ctrl+Z, sans rien changer.
// Ici, un pas sans effet sur le document est franchi, et le suivant est
// défait dans le même geste.
import { redo, undo } from "prosemirror-history";
import type { Command } from "prosemirror-state";

function withEffect(command: Command): Command {
  return (state, dispatch, view) => {
    if (!dispatch || !view) return command(state, dispatch, view);
    const start = view.state.doc;
    let applied = false;
    while (command(view.state, (tr) => view.dispatch(tr), view)) {
      applied = true;
      if (!view.state.doc.eq(start)) return true;
    }
    // Rien que des pas caducs : ils sont dépilés, sans effet à montrer.
    return applied && !view.state.doc.eq(start);
  };
}

export const undoWithEffect = withEffect(undo);
export const redoWithEffect = withEffect(redo);
