import { closeHistory, history, undo } from "prosemirror-history";
import { EditorState, type Transaction } from "prosemirror-state";
import { describe, expect, it } from "vitest";

import { schema } from "../note/schema";
import { setFigureAttrs } from "./figure-attrs";

// QA 0.10.0-16 (L91, option B de William) : « Modifier le croquis » puis
// Terminer n'est pas défait par Ctrl+Z, et les pas d'historique antérieurs
// (schéma posé, Régénérer) ne réécrivent plus l'image après coup.
const SKETCH = {
  attachmentId: "dessin-1.png",
  drawingSceneId: "dessin-1.scene.json",
};
const DIAGRAM = {
  attachmentId: "schema-1.png",
  diagramSceneId: "schema-1.scene.json",
  sketchAttachmentId: "dessin-1.png",
  alt: "Schéma mis au propre : Postes, Serveur",
};
const REGENERATED = {
  attachmentId: "schema-2.png",
  diagramSceneId: "schema-2.scene.json",
};
const EDITED = {
  attachmentId: "schema-3.png",
  diagramSceneId: "schema-3.scene.json",
  sketchAttachmentId: "dessin-2.png",
  drawingSceneId: "dessin-2.scene.json",
  alt: "Schéma mis au propre : Postes, Douane",
};

function start() {
  const doc = schema.nodeFromJSON({
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Synthèse" }] },
      { type: "image", attrs: SKETCH },
    ],
  });
  return EditorState.create({ doc, plugins: [history()] });
}

function imagePos(state: EditorState) {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (node.type.name === "image") at = pos;
  });
  return at;
}

function apply(
  state: EditorState,
  attrs: Record<string, unknown>,
  options?: { history?: boolean },
) {
  // Un pas par geste : des gestes rapprochés ne se fondent pas.
  const tr = closeHistory(
    setFigureAttrs(state.tr, imagePos(state), attrs, options),
  );
  return state.apply(tr);
}

function undone(state: EditorState) {
  let next = state;
  undo(state, (tr: Transaction) => {
    next = state.apply(tr);
  });
  return next;
}

const image = (state: EditorState) => state.doc.nodeAt(imagePos(state))!.attrs;

describe("attributs d'une figure et historique", () => {
  it("Ctrl+Z ne défait pas « Modifier le croquis » (schéma posé avant)", () => {
    let state = apply(start(), DIAGRAM);
    state = apply(state, EDITED, { history: false });
    state = undone(state);
    expect(image(state)).toMatchObject(EDITED);
  });

  it("Ctrl+Z ne défait pas « Modifier le croquis » (Régénérer avant)", () => {
    let state = apply(start(), DIAGRAM);
    state = apply(state, REGENERATED);
    state = apply(state, EDITED, { history: false });
    state = undone(state);
    expect(image(state)).toMatchObject(EDITED);
    state = undone(state);
    expect(image(state)).toMatchObject(EDITED);
  });

  it("un pas annulable reste annulable, attribut par attribut", () => {
    let state = apply(start(), DIAGRAM);
    state = apply(state, REGENERATED);
    state = undone(state);
    expect(image(state)).toMatchObject(DIAGRAM);
    state = undone(state);
    expect(image(state)).toMatchObject({ ...SKETCH, diagramSceneId: null });
  });
});
