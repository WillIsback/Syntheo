import { beforeAll, describe, expect, it } from "vitest";

import { inkColor } from "./ink";
import { drawSketch } from "./render";
import type { SketchElement } from "./scene";

function recorder() {
  const calls: { op: string; style?: string; text?: string }[] = [];
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    rect() {},
    roundRect() {},
    ellipse() {},
    fillRect() {
      calls.push({ op: "fillRect", style: ctx.fillStyle });
    },
    fill() {
      calls.push({ op: "fill", style: ctx.fillStyle });
    },
    stroke() {
      calls.push({ op: "stroke", style: ctx.strokeStyle });
    },
    fillText(text: string) {
      calls.push({ op: "text", text, style: ctx.fillStyle });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

beforeAll(() => {
  globalThis.Path2D = class {} as unknown as typeof Path2D;
});

const elements: SketchElement[] = [
  { id: "r1", type: "rect", ink: "green", x: 10, y: 10, w: 100, h: 50 },
  { id: "e1", type: "ellipse", ink: "black", x: 200, y: 10, w: 80, h: 50 },
  { id: "a1", type: "arrow", ink: "red", x1: 110, y1: 35, x2: 200, y2: 35 },
  { id: "t1", type: "text", ink: "ochre", x: 20, y: 20, text: "Bonjour" },
  {
    id: "s1",
    type: "stroke",
    ink: "green",
    size: 3,
    points: [
      [0, 0, 0.5],
      [5, 5, 0.5],
      [10, 0, 0.5],
    ],
  },
];

describe("drawSketch", () => {
  it("dessine chaque élément dans son encre", () => {
    const { ctx, calls } = recorder();
    drawSketch(ctx, elements, { mode: "light" });
    const strokes = calls.filter((c) => c.op === "stroke").map((c) => c.style);
    expect(strokes).toContain(inkColor("green", "light"));
    expect(strokes).toContain(inkColor("black", "light"));
    expect(strokes).toContain(inkColor("red", "light"));
    expect(calls.find((c) => c.op === "text")).toEqual({
      op: "text",
      text: "Bonjour",
      style: inkColor("ochre", "light"),
    });
    // Le trait libre est un contour rempli (perfect-freehand).
    expect(
      calls.some(
        (c) => c.op === "fill" && c.style === inkColor("green", "light"),
      ),
    ).toBe(true);
  });

  it("peint le fond quand il est demandé (PNG)", () => {
    const { ctx, calls } = recorder();
    drawSketch(ctx, [], {
      mode: "light",
      paper: { color: "papier", width: 680, height: 300 },
    });
    expect(calls[0]).toEqual({ op: "fillRect", style: "papier" });
  });

  it("met en évidence les éléments signalés (gomme, accroche)", () => {
    const { ctx, calls } = recorder();
    drawSketch(ctx, [elements[0]!], {
      mode: "dark",
      highlight: new Set(["r1"]),
      highlightColor: "surbrillance",
    });
    expect(calls.some((c) => c.style === "surbrillance")).toBe(true);
  });
});
