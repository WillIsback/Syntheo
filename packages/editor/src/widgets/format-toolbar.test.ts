import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it } from "vitest";

import { schema } from "../note/schema";
import {
  getClipBoundary,
  selectionHasText,
  selectionTouchesTitleHeading,
} from "./format-toolbar";

afterEach(() => {
  document.body.innerHTML = "";
});

function createState(from: number, to: number) {
  const doc = schema.node("doc", null, [
    schema.node("heading", { level: 1 }, [schema.text("Design sync")]),
    schema.node("paragraph", null, [schema.text("Follow up")]),
  ]);

  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, from, to),
  });
}

describe("selectionTouchesTitleHeading", () => {
  it("returns true for selections inside the title heading", () => {
    expect(selectionTouchesTitleHeading(createState(1, 12))).toBe(true);
  });

  it("returns true for selections spanning the title heading", () => {
    expect(selectionTouchesTitleHeading(createState(6, 18))).toBe(true);
  });

  it("returns false for body selections", () => {
    expect(selectionTouchesTitleHeading(createState(14, 20))).toBe(false);
  });

  it("returns false when the first block is not a title heading", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Body")]),
    ]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, 3),
    });

    expect(selectionTouchesTitleHeading(state)).toBe(false);
  });
});

// Issue 931 : un clic sur une image la sélectionne (sélection de nœud) ;
// aucune marque ne s'y applique, la barre ne doit pas s'afficher.
describe("selectionHasText", () => {
  const image = () => schema.nodes.image.create({ src: "image.png" });

  it("refuses an image selected by a click", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Avant")]),
      image(),
      schema.node("paragraph"),
    ]);
    const state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 7),
    });

    expect(state.selection).toBeInstanceOf(NodeSelection);
    expect(selectionHasText(state)).toBe(false);
  });

  it("refuses a range that holds no text", () => {
    const doc = schema.node("doc", null, [
      schema.node("paragraph"),
      image(),
      schema.node("paragraph"),
    ]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, doc.content.size - 1),
    });

    expect(selectionHasText(state)).toBe(false);
  });

  it("keeps selected text, even next to an image", () => {
    expect(selectionHasText(createState(14, 20))).toBe(true);
    const doc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Légende")]),
      image(),
      schema.node("paragraph"),
    ]);
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, doc.content.size - 1),
    });
    expect(selectionHasText(state)).toBe(true);
  });

  it("refuses an empty selection", () => {
    expect(selectionHasText(createState(14, 14))).toBe(false);
  });
});

describe("getClipBoundary", () => {
  it("returns the nearest overflow ancestor", () => {
    const scroller = document.createElement("div");
    scroller.style.overflowY = "auto";
    const inner = document.createElement("div");
    const target = document.createElement("div");
    inner.append(target);
    scroller.append(inner);
    document.body.append(scroller);

    expect(getClipBoundary(target)).toBe(scroller);
  });

  it("falls back to the element when there is no overflow ancestor", () => {
    const target = document.createElement("div");
    document.body.append(target);

    expect(getClipBoundary(target)).toBe(target);
  });
});

// Un dessin, un schéma ou une image sélectionnés ne sont pas du texte : la
// palette de mise en forme du texte ne s'affiche pas (retour de William,
// 2026-12-13).
describe("selectionHasText, dessin et texte", () => {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("Avant")]),
    schema.node("image", { src: "asset://dessin.png", drawingSceneId: "s1" }),
    schema.node("paragraph", null, [schema.text("Après")]),
  ]);

  it("refuse une image sélectionnée", () => {
    const state = EditorState.create({
      doc,
      selection: NodeSelection.create(doc, 7),
    });
    expect(state.selection.$from.nodeAfter?.type.name).toBe("image");
    expect(selectionHasText(state)).toBe(false);
  });

  it("accepte un texte sélectionné", () => {
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, 4),
    });
    expect(selectionHasText(state)).toBe(true);
  });
});
