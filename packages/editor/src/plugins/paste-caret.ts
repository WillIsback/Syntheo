import { NodeSelection, Plugin, PluginKey } from "prosemirror-state";

import { placeCaretAfter } from "./file-handler";

// Issue 988 (suite) : sous WebKitGTK, une capture collée arrive en HTML
// (<img src="blob:…">), insérée par le collage par défaut de ProseMirror,
// et non en fichier. La sélection restait sur l'image (NodeSelection, sans
// repère visible) et la frappe la remplaçait. Après une transaction de
// collage qui laisse une image ou une pièce jointe sélectionnée, le
// curseur passe juste après elle. La transaction ajoutée rejoint le
// collage dans l'historique : un seul Ctrl+Z le défait.
const MOVED_PAST = new Set(["image", "fileAttachment"]);

export function pasteCaretPlugin() {
  return new Plugin({
    key: new PluginKey("pasteCaret"),
    appendTransaction(transactions, _oldState, newState) {
      if (!transactions.some((tr) => tr.getMeta("uiEvent") === "paste")) {
        return null;
      }
      const { selection } = newState;
      if (
        !(selection instanceof NodeSelection) ||
        !MOVED_PAST.has(selection.node.type.name)
      ) {
        return null;
      }
      const tr = newState.tr;
      placeCaretAfter(tr, selection.to);
      return tr.selectionSet ? tr : null;
    },
  });
}
