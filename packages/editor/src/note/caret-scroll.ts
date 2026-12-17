// QA 0.10.0-26 (W1072, K1) : le curseur reste visible quand on tape, et
// après le collage d'une image.
// - La frappe passe par le beforeinput de react-prosemirror, qui insère le
//   texte sans scrollIntoView et annule l'événement natif : ni ProseMirror
//   ni la WebView ne défilaient. Une saisie (insert…, delete…) marque la
//   transaction suivante, qui reçoit scrollIntoView.
// - Le collage défile dans sa transaction, avant que l'image ait sa hauteur
//   (380 px de plus une fois chargée). Quand une image de la note finit de
//   charger, le curseur placé juste après une image par ce défilement, s'il
//   n'a pas bougé depuis, est ramené dans la vue. Une transaction hors
//   historique qui ne pose pas de sélection (image blob: pointée vers sa
//   pièce jointe) ne l'oublie pas.
import {
  type EditorState,
  Plugin,
  PluginKey,
  type Selection,
  type Transaction,
} from "prosemirror-state";

const MOVED_PAST = new Set(["image", "fileAttachment"]);

function caretAfterImage(state: EditorState): boolean {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $head } = selection;
  if ($head.parentOffset > 0) {
    return MOVED_PAST.has($head.nodeBefore?.type.name ?? "");
  }
  if ($head.depth === 0) return false;
  const index = $head.index($head.depth - 1);
  if (index === 0) return false;
  const before = $head.node($head.depth - 1).child(index - 1);
  return MOVED_PAST.has(before.type.name);
}

export function caretScrollPlugin() {
  let typing = false;
  // Curseur posé juste après une image par un défilement.
  let afterImage: Selection | null = null;

  return new Plugin({
    key: new PluginKey("caretScroll"),
    appendTransaction(transactions, _oldState, newState) {
      if (transactions.some((tr) => tr.selectionSet || tr.docChanged)) {
        // Une transaction ajoutée par un greffon placé après celui-ci arrive
        // seule au tour suivant : sa racine porte le défilement.
        const scrolled = transactions.some(
          (tr) =>
            tr.scrolledIntoView ||
            (tr.getMeta("appendedTransaction") as Transaction | undefined)
              ?.scrolledIntoView,
        );
        // Une image collée en blob: est pointée vers sa pièce jointe hors
        // historique, sans toucher la sélection (pasted-blob-images) : le
        // curseur retenu reste valable (QA 0.10.0-27, K4b).
        const kept =
          afterImage !== null &&
          transactions.every(
            (tr) =>
              !tr.selectionSet &&
              (!tr.docChanged || tr.getMeta("addToHistory") === false),
          );
        afterImage =
          (scrolled || kept) && caretAfterImage(newState)
            ? newState.selection
            : null;
      }
      if (!typing) return null;
      typing = false;
      if (
        !transactions.some((tr) => tr.docChanged) ||
        transactions.some((tr) => tr.scrolledIntoView)
      ) {
        return null;
      }
      return newState.tr.scrollIntoView();
    },
    view(view) {
      // En capture : avant le beforeinput de react-prosemirror, qui insère.
      const onBeforeInput = (event: Event) => {
        const type = (event as InputEvent).inputType ?? "";
        if (!type.startsWith("insert") && !type.startsWith("delete")) return;
        typing = true;
        // Expire au tour suivant de la boucle, pas en microtâche : pour un
        // événement de l'utilisateur, les microtâches passent après CHAQUE
        // écouteur, donc avant celui de react-prosemirror qui insère (QA
        // 0.10.0-27, K4c). L'insertion, synchrone ou lue par l'observateur
        // du DOM, arrive dans la même tâche.
        setTimeout(() => {
          typing = false;
        }, 0);
      };
      // `load` ne remonte pas : écouté en capture.
      const onLoad = (event: Event) => {
        if (!(event.target instanceof HTMLImageElement)) return;
        if (!afterImage || !view.state.selection.eq(afterImage)) return;
        view.dispatch(view.state.tr.scrollIntoView());
      };
      view.dom.addEventListener("beforeinput", onBeforeInput, true);
      view.dom.addEventListener("load", onLoad, true);
      return {
        destroy() {
          view.dom.removeEventListener("beforeinput", onBeforeInput, true);
          view.dom.removeEventListener("load", onLoad, true);
        },
      };
    },
  });
}
