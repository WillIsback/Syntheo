import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { describe, expect, it } from "vitest";

import { schema } from "@syntheo/editor/note";

import {
  drawingFrameKey,
  drawingFrameStatePlugin,
  finishDrawingTransaction,
  frameInsertPos,
  openDrawingTransaction,
} from "./frame-state";

function stateWith(...texts: string[]) {
  const doc = schema.node(
    "doc",
    null,
    texts.map((t) => schema.node("paragraph", null, t ? [schema.text(t)] : [])),
  );
  return EditorState.create({ doc, plugins: [drawingFrameStatePlugin()] });
}

const drawing = {
  src: "asset://dessin-a.png",
  attachmentId: "dessin-a.png",
  drawingSceneId: "dessin-a.scene.json",
  alt: "Dessin : Postes testeurs",
};

describe("cadre de dessin", () => {
  it("s'ouvre après le paragraphe du curseur", () => {
    let state = stateWith("un", "deux");
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 2)),
    );
    expect(frameInsertPos(state)).toBe(4);
    state = state.apply(openDrawingTransaction(state, { id: "f1" }));
    expect(drawingFrameKey.getState(state)).toMatchObject({
      id: "f1",
      pos: 4,
      replace: null,
    });
  });

  it("s'ouvre à la place d'une ligne vide, avant elle", () => {
    let state = stateWith("un", "");
    state = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 5)),
    );
    expect(frameInsertPos(state)).toBe(4);
  });

  it("garde la scène à rééditer dans son état", () => {
    let state = stateWith("un");
    const scene = {
      version: 1 as const,
      width: 680,
      height: 300,
      elements: [],
    };
    state = state.apply(
      openDrawingTransaction(state, { id: "f1", pos: 4, initialScene: scene }),
    );
    expect(drawingFrameKey.getState(state)?.initialScene).toBe(scene);
  });

  it("suit les modifications faites avant lui", () => {
    let state = stateWith("un", "deux");
    state = state.apply(openDrawingTransaction(state, { id: "f1", pos: 4 }));
    state = state.apply(state.tr.insertText("xx", 1));
    expect(drawingFrameKey.getState(state)?.pos).toBe(6);
  });

  it("insère l'image en une seule transaction et se ferme", () => {
    let state = stateWith("un", "deux");
    state = state.apply(openDrawingTransaction(state, { id: "f1", pos: 4 }));
    const tr = finishDrawingTransaction(state, drawing);
    expect(tr).not.toBeNull();
    state = state.apply(tr!);
    expect(drawingFrameKey.getState(state)).toBeNull();
    const image = state.doc.child(1);
    expect(image.type.name).toBe("image");
    expect(image.attrs).toMatchObject(drawing);
  });

  it("remplace l'image rééditée en gardant sa largeur", () => {
    let state = stateWith("un");
    const old = schema.nodes.image!.create({
      ...drawing,
      attachmentId: "dessin-old.png",
      drawingSceneId: "dessin-old.scene.json",
      editorWidth: 60,
    });
    state = state.apply(state.tr.insert(4, old));
    state = state.apply(
      openDrawingTransaction(state, {
        id: "f2",
        pos: 4,
        replace: { sceneId: "dessin-old.scene.json" },
      }),
    );
    state = state.apply(finishDrawingTransaction(state, drawing)!);
    expect(state.doc.childCount).toBe(2);
    expect(state.doc.child(1).attrs).toMatchObject({
      ...drawing,
      editorWidth: 60,
    });
  });

  it("ne laisse pas l'image rééditée sélectionnée", () => {
    let state = stateWith("un", "deux");
    const old = schema.nodes.image!.create({ ...drawing });
    state = state.apply(state.tr.insert(4, old));
    state = state.apply(
      state.tr.setSelection(NodeSelection.create(state.doc, 4)),
    );
    state = state.apply(
      openDrawingTransaction(state, {
        id: "f3",
        pos: 4,
        replace: { sceneId: drawing.drawingSceneId },
      }),
    );
    expect(state.selection).toBeInstanceOf(TextSelection);
    expect(state.selection.from).toBeGreaterThan(4 + old.nodeSize);
  });

  it("se ferme si l'image rééditée a disparu", () => {
    let state = stateWith("un");
    const old = schema.nodes.image!.create({ ...drawing });
    state = state.apply(state.tr.insert(4, old));
    state = state.apply(
      openDrawingTransaction(state, {
        id: "f2",
        pos: 4,
        replace: { sceneId: drawing.drawingSceneId },
      }),
    );
    state = state.apply(state.tr.delete(4, 5));
    expect(drawingFrameKey.getState(state)).toBeNull();
    expect(finishDrawingTransaction(state, drawing)).toBeNull();
  });

  it("n'ouvre qu'un cadre à la fois", () => {
    let state = stateWith("un");
    state = state.apply(openDrawingTransaction(state, { id: "f1", pos: 4 }));
    state = state.apply(openDrawingTransaction(state, { id: "f2", pos: 0 }));
    expect(drawingFrameKey.getState(state)?.id).toBe("f1");
  });
});

// QA 0.10.0-13 : « / » tapé (menu ouvert), puis Ctrl Maj D : le menu se
// fermait, mais le « / » restait dans le texte. Le « / » seul d'une
// commande abandonnée par le raccourci est retiré à l'ouverture du cadre.
describe("cadre ouvert juste après un « / »", () => {
  const typed = (texts: string[], cursor: number) => {
    const state = stateWith(...texts);
    return state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, cursor)),
    );
  };

  it("retire le « / » seul d'une ligne et prend sa place", () => {
    let state = typed(["un", "/"], 6);
    state = state.apply(openDrawingTransaction(state, { id: "f1" }));
    expect(state.doc.textContent).toBe("un");
    expect(drawingFrameKey.getState(state)?.pos).toBe(4);
  });

  it("retire le « / » tapé après un espace en fin de ligne", () => {
    let state = typed(["un /"], 5);
    state = state.apply(openDrawingTransaction(state, { id: "f1" }));
    expect(state.doc.textContent).toBe("un ");
    expect(drawingFrameKey.getState(state)?.pos).toBe(5);
  });

  it("garde un « / » qui fait partie du texte", () => {
    let state = typed(["et/ou"], 4);
    state = state.apply(openDrawingTransaction(state, { id: "f1" }));
    expect(state.doc.textContent).toBe("et/ou");
  });

  it("garde une commande en cours de saisie, qui n'est pas un « / » seul", () => {
    let state = typed(["/des"], 5);
    state = state.apply(openDrawingTransaction(state, { id: "f1" }));
    expect(state.doc.textContent).toBe("/des");
  });
});
