import {
  closeHistory,
  history,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "prosemirror-history";
import {
  EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { describe, expect, it } from "vitest";

import { setFigureAttrs } from "../node-views/figure-attrs";
import {
  redoKey,
  redoWithEffect,
  undoKey,
  undoWithEffect,
} from "./history-commands";
import { buildKeymap } from "./keymap";
import { schema } from "./schema";

// QA 0.10.0-22 et -23 (D-W3) : un pas hors historique (« Modifier le
// croquis », « Revenir au croquis précédent ») rend caducs les pas plus
// anciens de l'image (option B de William). Ctrl+Z les consommait un par
// un, sans effet visible. Chaque Ctrl+Z a désormais un effet.
function view(state: EditorState) {
  const v = {
    state,
    dispatched: 0,
    dispatch(tr: Transaction) {
      v.dispatched += 1;
      v.state = v.state.apply(tr);
    },
  };
  return v;
}

function imagePos(state: EditorState) {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.name === "image") at = pos;
  });
  return at;
}

function gesture(
  v: ReturnType<typeof view>,
  attrs: Record<string, unknown>,
  options?: { history?: boolean },
) {
  v.dispatch(
    closeHistory(setFigureAttrs(v.state.tr, imagePos(v.state), attrs, options)),
  );
}

function start() {
  return view(
    EditorState.create({
      doc: schema.nodeFromJSON({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Synthèse" }] },
          {
            type: "image",
            attrs: {
              attachmentId: "dessin-1.png",
              drawingSceneId: "dessin-1.scene.json",
            },
          },
        ],
      }),
      plugins: [history()],
    }),
  );
}

const run = (command: typeof undoWithEffect, v: ReturnType<typeof view>) =>
  command(v.state, v.dispatch, v as unknown as EditorView);

// QA 0.10.0-24 (D-H2, suite) : une touche que le keymap laisse passer
// déclenche l'annulation native (beforeinput historyUndo), que
// prosemirror-history traite avec undo simple, curseur compris. Le keymap
// consomme donc la touche quand la pile n'a que des pas caducs. (Pour
// Ctrl+Z et Ctrl+Y seuls, prosemirror-view bloque déjà l'action native ;
// pas pour Ctrl+Maj+Z.) Les keyCode sont ceux qu'envoient les navigateurs.
describe("keymap de la note, pas caducs seuls", () => {
  function mounted(withStale: boolean) {
    const v = start();
    if (withStale) {
      // Un pas caduc à défaire (s1) et un à refaire (s2).
      gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
      gesture(v, { attachmentId: "schema-2.png", diagramSceneId: "s2" });
      undo(v.state, v.dispatch);
      gesture(
        v,
        { attachmentId: "schema-3.png", diagramSceneId: "s3" },
        { history: false },
      );
    }
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 5)));
    // reconfigure garde l'état du greffon d'historique, pas caducs compris.
    const state = v.state.reconfigure({
      plugins: [buildKeymap(), ...v.state.plugins],
    });
    let dispatched = 0;
    const host = document.body.appendChild(document.createElement("div"));
    const editor: EditorView = new EditorView(host, {
      state,
      dispatchTransaction(tr) {
        dispatched += 1;
        editor.updateState(editor.state.apply(tr));
      },
    });
    return { editor, dispatches: () => dispatched };
  }

  const press = (editor: EditorView, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", {
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
      ...init,
    });
    editor.dom.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("Ctrl+Z, Ctrl+Maj+Z et Ctrl+Y sont consommés, sans dispatch", () => {
    const { editor, dispatches } = mounted(true);
    const before = editor.state;
    expect(undoDepth(before)).toBe(1);
    expect(redoDepth(before)).toBe(1);

    expect(press(editor, { key: "z", keyCode: 90 })).toBe(true);
    expect(press(editor, { key: "Z", keyCode: 90, shiftKey: true })).toBe(true);
    expect(press(editor, { key: "y", keyCode: 89 })).toBe(true);
    expect(dispatches()).toBe(0);
    expect(editor.state).toBe(before);
    expect(editor.state.selection.from).toBe(5);
    editor.destroy();
  });

  it("pile vide : la commande du keymap laisse passer, comme avant", () => {
    const { editor, dispatches } = mounted(false);
    expect(undoDepth(editor.state)).toBe(0);
    expect(undoKey(editor.state, editor.dispatch, editor)).toBe(false);
    expect(redoKey(editor.state, editor.dispatch, editor)).toBe(false);
    expect(dispatches()).toBe(0);
    editor.destroy();
  });
});

describe("Ctrl+Z après « Modifier le croquis »", () => {
  it("ne consomme pas de pas sans effet", () => {
    const v = start();
    gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
    gesture(v, { attachmentId: "schema-2.png", diagramSceneId: "s2" });
    gesture(
      v,
      { attachmentId: "schema-3.png", diagramSceneId: "s3" },
      { history: false },
    );
    v.dispatch(closeHistory(v.state.tr.insertText("!", 9)));
    expect(undoDepth(v.state)).toBe(3);

    const before = v.state.doc;
    expect(run(undoWithEffect, v)).toBe(true);
    expect(v.state.doc.eq(before)).toBe(false);
    expect(v.state.doc.textContent).toBe("Synthèse");

    // Les deux pas caducs de l'image : pas d'effet, pas de Ctrl+Z perdu.
    const after = v.state;
    expect(run(undoWithEffect, v)).toBe(false);
    expect(v.state).toBe(after);
    expect(v.state.doc.child(1).attrs.attachmentId).toBe("schema-3.png");
  });

  // QA 0.10.0-24 (D-H2) : une pile faite uniquement de pas caducs ne
  // dispatche rien, ni sélection ni défilement.
  it("pile de pas caducs seuls : état intact, aucun dispatch", () => {
    const v = start();
    gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
    gesture(v, { attachmentId: "schema-2.png", diagramSceneId: "s2" });
    gesture(
      v,
      { attachmentId: "schema-3.png", diagramSceneId: "s3" },
      { history: false },
    );
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 5)));
    const before = v.state;
    v.dispatched = 0;

    expect(run(undoWithEffect, v)).toBe(false);
    expect(run(redoWithEffect, v)).toBe(false);
    expect(v.dispatched).toBe(0);
    expect(v.state).toBe(before);
    expect(v.state.selection.from).toBe(5);
    expect(undoDepth(v.state)).toBe(2);
  });

  it("pas caducs au-dessus d'un pas visible : un appui défait le pas visible", () => {
    const v = start();
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 4)));
    v.dispatch(closeHistory(v.state.tr.insertText("!", 9)));
    gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
    gesture(
      v,
      { attachmentId: "schema-3.png", diagramSceneId: "s3" },
      { history: false },
    );
    v.dispatch(v.state.tr.setSelection(TextSelection.create(v.state.doc, 3)));

    expect(run(undoWithEffect, v)).toBe(true);
    expect(v.state.doc.textContent).toBe("Synthèse");
    expect(v.state.doc.child(1).attrs.attachmentId).toBe("schema-3.png");
    // La sélection est celle qu'enregistrait le pas défait.
    expect(v.state.selection.from).toBe(4);
    expect(undoDepth(v.state)).toBe(0);
  });

  it("Ctrl+Maj+Z refait le pas défait, sans pas mort", () => {
    const v = start();
    gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
    gesture(
      v,
      { attachmentId: "schema-3.png", diagramSceneId: "s3" },
      { history: false },
    );
    v.dispatch(closeHistory(v.state.tr.insertText("!", 9)));
    run(undoWithEffect, v);
    run(undoWithEffect, v);
    expect(run(redoWithEffect, v)).toBe(true);
    expect(v.state.doc.textContent).toBe("Synthèse!");
  });

  it("garde l'annulation ordinaire d'un pas visible", () => {
    const v = start();
    gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
    gesture(v, { attachmentId: "schema-2.png", diagramSceneId: "s2" });
    expect(run(undoWithEffect, v)).toBe(true);
    expect(v.state.doc.child(1).attrs.attachmentId).toBe("schema-1.png");
    expect(run(undoWithEffect, v)).toBe(true);
    expect(v.state.doc.child(1).attrs.attachmentId).toBe("dessin-1.png");
    expect(run(undoWithEffect, v)).toBe(false);
  });
});

// Témoin : la commande d'origine consomme bien un pas sans effet.
it("témoin : undo seul perd un Ctrl+Z après « Modifier le croquis »", () => {
  const v = start();
  gesture(v, { attachmentId: "schema-1.png", diagramSceneId: "s1" });
  gesture(
    v,
    { attachmentId: "schema-3.png", diagramSceneId: "s3" },
    { history: false },
  );
  const before = v.state.doc;
  expect(undo(v.state, v.dispatch)).toBe(true);
  expect(v.state.doc.eq(before)).toBe(true);
  expect(redo).toBeTypeOf("function");
});
