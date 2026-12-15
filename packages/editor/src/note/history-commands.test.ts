import {
  closeHistory,
  history,
  redo,
  undo,
  undoDepth,
} from "prosemirror-history";
import {
  EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { describe, expect, it } from "vitest";

import { setFigureAttrs } from "../node-views/figure-attrs";
import { redoWithEffect, undoWithEffect } from "./history-commands";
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
