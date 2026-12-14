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
    setLineDash(segments: number[]) {
      calls.push({ op: "dash", text: segments.join(",") });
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

  // Issue 991 : un texte sur plusieurs lignes est peint ligne par ligne.
  it("peint chaque ligne d'un texte écrit sur plusieurs lignes", () => {
    const { ctx, calls } = recorder();
    drawSketch(
      ctx,
      [
        {
          id: "t",
          type: "text",
          ink: "black",
          x: 0,
          y: 0,
          text: "Livraison\nmardi",
        },
      ],
      { mode: "light" },
    );
    expect(calls.filter((c) => c.op === "text").map((c) => c.text)).toEqual([
      "Livraison",
      "mardi",
    ]);
  });

  // Issue 990 : pointes de flèche (aucune, une, deux).
  it("peint les pointes demandées : aucune, une, deux", () => {
    const strokes = (heads?: "none" | "end" | "both") => {
      const { ctx, calls } = recorder();
      drawSketch(
        ctx,
        [
          {
            id: "a",
            type: "arrow",
            ink: "black",
            x1: 0,
            y1: 0,
            x2: 100,
            y2: 0,
            ...(heads ? { heads } : {}),
          },
        ],
        { mode: "light" },
      );
      return calls.filter((c) => c.op === "stroke").length;
    };
    expect(strokes()).toBe(2);
    expect(strokes("end")).toBe(2);
    expect(strokes("none")).toBe(1);
    expect(strokes("both")).toBe(3);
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

  // QA 0.10.0-19 (point 4) : un liseré du fond sépare le halo du trait,
  // dans l'ordre halo, liseré, encre.
  it("sépare le halo du trait par un liseré du fond", () => {
    const { ctx, calls } = recorder();
    drawSketch(ctx, [elements[0]!], {
      mode: "light",
      highlight: new Set(["r1"]),
      highlightColor: "surbrillance",
      highlightGap: "fond",
    });
    const styles = calls
      .map((c) => c.style)
      .filter((style) => style === "surbrillance" || style === "fond");
    expect(styles[0]).toBe("surbrillance");
    expect(styles).toContain("fond");
    expect(styles.lastIndexOf("surbrillance")).toBeLessThan(
      styles.indexOf("fond"),
    );
  });

  // Point 3 de la QA 0.10.0-5 (option A) : un ajout du modèle reporté dans
  // le croquis se trace en pointillé, comme dans le schéma.
  it("trace en pointillé ce que le modèle a ajouté, en plein le reste", () => {
    const { ctx, calls } = recorder();
    drawSketch(
      ctx,
      [
        { ...elements[0]!, origin: "ajout" },
        { ...elements[2]!, origin: "ajout" },
        elements[1]!,
      ],
      { mode: "light" },
    );
    const dashes = calls.filter((c) => c.op === "dash").map((c) => c.text);
    expect(dashes).toEqual(["6,5", "6,5", ""]);
  });
});
