import { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { describe, expect, it, vi } from "vitest";

import { schema } from "@syntheo/editor/note";

import type { SketchScene } from "../sketch/scene";
import { editDrawing, openDrawing } from "./frame-actions";
import { drawingFrameKey, drawingFrameStatePlugin } from "./frame-state";

const scene: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [],
};

function fakeView() {
  const image = schema.nodes.image!.create({
    src: "asset://d.png",
    attachmentId: "d.png",
    drawingSceneId: "d.scene.json",
  });
  const doc = schema.node("doc", null, [schema.node("paragraph"), image]);
  const view = {
    state: EditorState.create({ doc, plugins: [drawingFrameStatePlugin()] }),
    dispatch: vi.fn((tr) => {
      view.state = view.state.apply(tr);
    }),
    focus: vi.fn(),
  };
  return view as typeof view & EditorView;
}

describe("réédition d'un dessin", () => {
  it("ouvre le cadre avec la scène relue", async () => {
    const view = fakeView();
    const opened = await editDrawing(
      view,
      { pos: 2, sceneId: "d.scene.json" },
      async () => scene,
    );
    expect(opened).toBe(true);
    expect(drawingFrameKey.getState(view.state)).toMatchObject({
      pos: 2,
      replace: { sceneId: "d.scene.json" },
      initialScene: scene,
    });
  });

  it("n'ouvre rien si la scène est illisible ou absente", async () => {
    const view = fakeView();
    const opened = await editDrawing(
      view,
      { pos: 2, sceneId: "d.scene.json" },
      async () => null,
    );
    expect(opened).toBe(false);
    expect(view.dispatch).not.toHaveBeenCalled();
    expect(drawingFrameKey.getState(view.state)).toBeNull();
  });

  it("n'ouvre rien si l'image a changé pendant la lecture", async () => {
    const view = fakeView();
    const opened = await editDrawing(
      view,
      { pos: 2, sceneId: "d.scene.json" },
      async () => {
        view.state = view.state.apply(view.state.tr.delete(2, 3));
        return scene;
      },
    );
    expect(opened).toBe(false);
  });
});

describe("ouvrir un dessin", () => {
  it("ouvre un cadre vide au curseur", () => {
    const view = fakeView();
    expect(openDrawing(view)).toBe(true);
    expect(drawingFrameKey.getState(view.state)).toMatchObject({
      replace: null,
      initialScene: null,
    });
  });

  it("n'ouvre pas un second cadre", () => {
    const view = fakeView();
    openDrawing(view);
    expect(openDrawing(view)).toBe(false);
  });

  it("refuse un éditeur sans cadre de dessin", () => {
    const view = fakeView();
    view.state = EditorState.create({ doc: view.state.doc });
    expect(openDrawing(view)).toBe(false);
  });
});
