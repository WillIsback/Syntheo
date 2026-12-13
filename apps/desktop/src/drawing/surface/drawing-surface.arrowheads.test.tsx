import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// L'export PNG (canvas réel) est hors de portée de jsdom.
vi.mock("./export-png", () => ({
  exportSketchPng: async () => new Uint8Array([1]),
}));

import type { SketchScene } from "../sketch/scene";
import { DrawingSurface } from "./drawing-surface";

// Issue 990 : le choix des pointes s'applique au prochain tracé et à une
// flèche sélectionnée.
beforeEach(() => {
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({
    left: 0,
    top: 0,
    width: 680,
    height: 300,
  } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ARROW: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    {
      id: "f",
      type: "arrow",
      ink: "green",
      x1: 100,
      y1: 150,
      x2: 400,
      y2: 150,
    },
  ],
};

async function finish(onFinish: ReturnType<typeof vi.fn>) {
  fireEvent.click(screen.getByRole("button", { name: "Finish drawing" }));
  await waitFor(() => expect(onFinish).toHaveBeenCalled());
  return (onFinish.mock.calls[0]![0] as { scene: SketchScene }).scene;
}

describe("pointes de flèche dans le cadre de dessin", () => {
  it("s'appliquent à la flèche sélectionnée", async () => {
    const onFinish = vi.fn();
    const { container } = render(
      <DrawingSurface
        initialScene={ARROW}
        onFinish={onFinish}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.queryByRole("group", { name: "Arrowheads" })).toBeNull();
    const canvas = container.querySelector("canvas")!;
    fireEvent.pointerDown(canvas, {
      button: 0,
      clientX: 250,
      clientY: 150,
      pointerId: 1,
    });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Two arrowheads" }));
    const scene = await finish(onFinish);
    expect(scene.elements[0]).toMatchObject({ id: "f", heads: "both" });
  });

  it("s'appliquent au prochain tracé de l'outil Flèche", async () => {
    const onFinish = vi.fn();
    const { container } = render(
      <DrawingSurface
        initialScene={ARROW}
        onFinish={onFinish}
        onCancel={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Arrow" }));
    fireEvent.click(
      screen.getByRole("button", { name: "No arrowhead (line)" }),
    );
    const canvas = container.querySelector("canvas")!;
    fireEvent.pointerDown(canvas, {
      button: 0,
      clientX: 100,
      clientY: 50,
      pointerId: 2,
    });
    fireEvent.pointerMove(canvas, { clientX: 400, clientY: 50, pointerId: 2 });
    fireEvent.pointerUp(canvas, { pointerId: 2 });
    const scene = await finish(onFinish);
    const drawn = scene.elements.find(
      (e) => e.type === "arrow" && e.id !== "f",
    );
    expect(drawn).toMatchObject({ heads: "none" });
    expect(scene.elements[0]).not.toHaveProperty("heads");
  });
});
