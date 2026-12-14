import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PainterOverlay } from "./layered-painter";

// L'export PNG (canvas réel) est hors de portée de jsdom.
vi.mock("./export-png", () => ({
  exportSketchPng: async () => new Uint8Array([1]),
}));

// Le dernier décor demandé au peintre : ce que l'écran montrerait.
const painted = vi.hoisted(() => ({
  read: null as null | (() => PainterOverlay),
}));
vi.mock("./layered-painter", async (importOriginal) => {
  const real = await importOriginal<typeof import("./layered-painter")>();
  return {
    ...real,
    createLayeredPainter: (
      deps: Parameters<typeof real.createLayeredPainter>[0],
    ) => {
      const painter = real.createLayeredPainter(deps);
      return {
        ...painter,
        schedule(read: () => PainterOverlay) {
          painted.read = read;
          painter.schedule(read);
        },
        paintNow(read: () => PainterOverlay) {
          painted.read = read;
          painter.paintNow(read);
        },
      };
    },
  };
});

import { DrawingSurface } from "./drawing-surface";

beforeEach(() => {
  painted.read = null;
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({ left: 0, top: 0, width: 680, height: 300 } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// QA 0.10.0-17 (D-C3) : une flèche sélectionnée se voit nettement : halo
// de surbrillance sur le trait et poignées à ses deux bouts, pas seulement
// un cadre pointillé de quelques pixels de haut.
describe("aspect d'une flèche sélectionnée", () => {
  it("met la flèche en surbrillance, avec une poignée à chaque bout", () => {
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "f",
              type: "arrow",
              ink: "black",
              x1: 100,
              y1: 90,
              x2: 300,
              y2: 95,
            },
          ],
        }}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    const root = container.querySelector("[data-drawing-surface]")!;
    fireEvent.keyDown(root, { key: "v" });
    const canvas = container.querySelector("canvas")!;
    fireEvent.pointerDown(canvas, {
      button: 0,
      clientX: 200,
      clientY: 92,
      pointerId: 1,
    });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    const overlay = painted.read!();
    expect([...(overlay.highlight ?? [])]).toEqual(["f"]);
    expect(overlay.highlightColor).toBeTruthy();

    const squares: [number, number][] = [];
    const ctx = new Proxy(
      {
        fillRect: (x: number, y: number, w: number, h: number) =>
          squares.push([x + w / 2, y + h / 2]),
      },
      {
        get: (target, key) =>
          key in target ? target[key as keyof typeof target] : () => {},
        set: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    overlay.decorate!(ctx);
    expect(squares).toEqual(
      expect.arrayContaining([
        [100, 90],
        [300, 95],
      ]),
    );
  });
});
