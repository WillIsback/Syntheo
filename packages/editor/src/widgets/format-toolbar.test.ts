import { EditorState, NodeSelection, TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it } from "vitest";

import { schema } from "../note/schema";
import {
  getClipBoundary,
  selectionIsFormattable,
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
describe("selectionIsFormattable", () => {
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
    expect(selectionIsFormattable(state)).toBe(false);
  });

  it("accepte un texte sélectionné", () => {
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, 1, 4),
    });
    expect(selectionIsFormattable(state)).toBe(true);
  });
});
