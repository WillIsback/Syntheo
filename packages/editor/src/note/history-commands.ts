// Ctrl+Z et Ctrl+Maj+Z qui ont toujours un effet (QA 0.10.0-22 et -23,
// D-W3). Un pas hors historique sur une figure (« Modifier le croquis »,
// « Revenir au croquis précédent ») remplace le nœud : les pas plus anciens
// de cette image deviennent caducs (option B de William, figure-attrs.ts).
// ProseMirror les dépile quand même, un par Ctrl+Z, sans rien changer.
// Ici, un pas sans effet sur le document est franchi, et le suivant est
// défait dans le même geste. Si la pile ne contient que des pas caducs,
// rien n'est dispatché : ni sélection ni défilement (QA 0.10.0-24, D-H2).
import { redo, undo } from "prosemirror-history";
import type { Command, EditorState } from "prosemirror-state";

// Rejoue la commande à blanc, sans dispatcher : vrai si un pas de la pile
// change le document.
function reachesEffect(command: Command, state: EditorState): boolean {
  let current = state;
  let moved = true;
  while (moved) {
    moved = command(current, (tr) => {
      current = current.apply(tr);
    });
    if (!current.doc.eq(state.doc)) return true;
  }
  return false;
}

function withEffect(command: Command): Command {
  return (state, dispatch, view) => {
    if (!dispatch || !view) return command(state, dispatch, view);
    if (!reachesEffect(command, view.state)) return false;
    const start = view.state.doc;
    while (command(view.state, (tr) => view.dispatch(tr), view)) {
      if (!view.state.doc.eq(start)) return true;
    }
    return false;
  };
}

export const undoWithEffect = withEffect(undo);
export const redoWithEffect = withEffect(redo);

// Pour le keymap : une touche laissée passer déclenche l'annulation native
// (beforeinput historyUndo ou historyRedo), que prosemirror-history traite
// avec undo ou redo simple et qui dépilerait les pas caducs, curseur compris
// (QA 0.10.0-24, D-H2). Quand la pile n'a que des pas caducs, la touche est
// consommée sans dispatch. Une pile vide la laisse passer, comme avant.
function consumingStale(effect: Command, plain: Command): Command {
  return (state, dispatch, view) =>
    effect(state, dispatch, view) || (!!dispatch && plain(state));
}

export const undoKey = consumingStale(undoWithEffect, undo);
export const redoKey = consumingStale(redoWithEffect, redo);
