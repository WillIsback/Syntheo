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

// Issue 989 : une poignée au coin bas-droit agrandit la largeur, jusqu'à la
// largeur de la note, et la hauteur ; le dessin ne bouge pas.
const NOTE_WIDTH = 1000;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
    function (this: HTMLElement) {
      return this.hasAttribute("data-note") ? NOTE_WIDTH : 0;
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BOX: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 600, h: 200 },
  ],
};

function open() {
  const onFinish = vi.fn();
  render(
    <div data-note="">
      <DrawingSurface
        initialScene={BOX}
        onFinish={onFinish}
        onCancel={vi.fn()}
      />
    </div>,
  );
  const handle = screen.getByRole("button", { name: "Resize drawing" });
  return { onFinish, handle };
}

async function finished(onFinish: ReturnType<typeof vi.fn>) {
  fireEvent.click(screen.getByRole("button", { name: "Finish drawing" }));
  await waitFor(() => expect(onFinish).toHaveBeenCalled());
  return (onFinish.mock.calls[0]![0] as { scene: SketchScene }).scene;
}

function drag(handle: HTMLElement, dx: number, dy: number) {
  fireEvent.pointerDown(handle, { button: 0, clientX: 500, clientY: 500 });
  fireEvent.pointerMove(window, { clientX: 500 + dx, clientY: 500 + dy });
  fireEvent.pointerUp(window, { clientX: 500 + dx, clientY: 500 + dy });
}

describe("poignée de coin du cadre de dessin", () => {
  it("agrandit largeur et hauteur ; le dessin garde ses coordonnées", async () => {
    const { onFinish, handle } = open();
    drag(handle, 120, 80);
    const scene = await finished(onFinish);
    expect(scene.width).toBe(800);
    expect(scene.height).toBe(380);
    expect(scene.elements[0]).toMatchObject({ x: 20, y: 40, w: 600, h: 200 });
  });

  it("ne dépasse pas la largeur de la note", async () => {
    const { onFinish, handle } = open();
    drag(handle, 900, 0);
    const scene = await finished(onFinish);
    expect(scene.width).toBe(NOTE_WIDTH - 2);
  });

  it("ne rogne pas le dessin en rétrécissant", async () => {
    const { onFinish, handle } = open();
    drag(handle, -400, -250);
    const scene = await finished(onFinish);
    expect(scene.width).toBeGreaterThanOrEqual(620);
    expect(scene.height).toBeGreaterThanOrEqual(240);
  });

  it("se règle aussi au clavier, par pas de 20 px", async () => {
    const { onFinish, handle } = open();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    const scene = await finished(onFinish);
    expect(scene.width).toBe(720);
    expect(scene.height).toBe(320);
  });
});
