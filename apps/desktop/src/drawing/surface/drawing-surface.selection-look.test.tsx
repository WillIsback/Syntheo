import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
    expect(overlay.highlightGap).toBeTruthy();

    // Poignées : carrés bordés (strokeRect), remplis d'une autre couleur
    // que le halo (QA 0.10.0-18, D-C3 bis).
    const squares: [number, number][] = [];
    const fills: string[] = [];
    const ctx = new Proxy(
      {
        fillStyle: "",
        fillRect(this: { fillStyle: string }) {
          fills.push(this.fillStyle);
        },
        strokeRect: (x: number, y: number, w: number, h: number) => {
          if (w < 12) squares.push([x + w / 2, y + h / 2]);
        },
      },
      {
        get: (target, key) =>
          key in target ? target[key as keyof typeof target] : () => {},
        set: (target, key, value) => {
          if (key === "fillStyle") target.fillStyle = value;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    overlay.decorate!(ctx);
    expect(squares).toEqual(
      expect.arrayContaining([
        [100, 90],
        [300, 95],
      ]),
    );
    expect(fills.length).toBeGreaterThan(0);
    expect(fills.every((f) => f !== overlay.highlightColor)).toBe(true);
  });
});

// QA 0.10.0-19 (point 5) : la barre montre l'encre de l'élément choisi, pas
// la dernière encre de dessin.
describe("encre de la sélection dans la barre", () => {
  it("montre l'encre noire d'une flèche noire sélectionnée", () => {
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

    const pressed = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");
    expect(pressed("Black ink")).toBe("true");
    expect(pressed("Green ink")).toBe("false");
  });
});

// QA 0.10.0-20 (D-A) : le cadre pointillé d'une boîte sélectionnée était un
// trait de 1 px sur des coordonnées entières, fondu sur 2 px à moins de
// 3:1. Il fait 2 px : deux rangées pleines, couleur entière.
describe("cadre de sélection d'une boîte", () => {
  it("est tracé sur 2 px", () => {
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "b",
              type: "rect",
              ink: "green",
              x: 40,
              y: 60,
              w: 130,
              h: 60,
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
      clientX: 100,
      clientY: 61,
      pointerId: 1,
    });
    fireEvent.pointerUp(canvas, { pointerId: 1 });

    const frames: number[] = [];
    const target = {
      lineWidth: 1,
      strokeRect(
        this: { lineWidth: number },
        _x: number,
        _y: number,
        w: number,
      ) {
        if (w > 20) frames.push(this.lineWidth);
      },
    };
    const ctx = new Proxy(target, {
      get: (t, key) => (key in t ? t[key as keyof typeof t] : () => {}),
      set: (t, key, value) => {
        if (key === "lineWidth") t.lineWidth = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    painted.read!().decorate!(ctx);
    expect(frames.length).toBeGreaterThan(0);
    expect(Math.min(...frames)).toBeGreaterThanOrEqual(2);
  });
});

// QA 0.10.0-21 (D-B bis) : une flèche ou un trait seul n'a pas de cadre
// pointillé, qui rayait le libellé ; le halo et les poignées suffisent.
describe("cadre d'une flèche seule", () => {
  it("n'est pas tracé", () => {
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

    const dashed: number[] = [];
    let dash: number[] = [];
    const target = {
      setLineDash(d: number[]) {
        dash = d;
      },
      strokeRect(_x: number, _y: number, w: number) {
        if (dash.length) dashed.push(w);
      },
    };
    const ctx = new Proxy(target, {
      get: (t, key) => (key in t ? t[key as keyof typeof t] : () => {}),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    painted.read!().decorate?.(ctx);
    expect(dashed).toEqual([]);
  });
});

// QA 0.10.0-22 (D-F) : pendant la modification d'un texte, son cadre
// pointillé gardait l'ancienne largeur et rayait la saisie. Le texte en
// modification n'a pas de cadre.
describe("cadre d'un texte en modification", () => {
  it("n'est pas tracé", () => {
    const { container } = render(
      <DrawingSurface
        initialScene={{
          version: 1,
          width: 680,
          height: 300,
          elements: [
            {
              id: "t",
              type: "text",
              ink: "red",
              x: 100,
              y: 60,
              w: 150,
              h: 20,
              text: "Capacité du serveur ?",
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
      clientX: 120,
      clientY: 70,
      pointerId: 1,
    });
    fireEvent.pointerUp(canvas, { pointerId: 1 });
    fireEvent.doubleClick(canvas, { clientX: 120, clientY: 70 });
    expect(screen.getByRole("textbox", { name: "Text" })).toBeTruthy();

    const dashed: number[] = [];
    let dash: number[] = [];
    const target = {
      setLineDash(d: number[]) {
        dash = d;
      },
      strokeRect(_x: number, _y: number, w: number) {
        if (dash.length) dashed.push(w);
      },
    };
    const ctx = new Proxy(target, {
      get: (t, key) => (key in t ? t[key as keyof typeof t] : () => {}),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    painted.read!().decorate?.(ctx);
    expect(dashed).toEqual([]);
  });
});
