import { describe, expect, it } from "vitest";

import type { SketchElement } from "./scene";
import { beginGesture, hitElement } from "./tools";

let n = 0;
const ids = () => `e${++n}`;
const rect: SketchElement = {
  id: "r1",
  type: "rect",
  ink: "green",
  x: 10,
  y: 10,
  w: 100,
  h: 60,
};
const other: SketchElement = {
  id: "r2",
  type: "rect",
  ink: "green",
  x: 300,
  y: 10,
  w: 100,
  h: 60,
};

describe("gestes", () => {
  it("trace un rectangle en glissant, normalisé quel que soit le sens", () => {
    const g = beginGesture(
      { tool: "rect", ink: "black", elements: [], newId: ids },
      { x: 50, y: 80 },
    );
    g.move({ x: 10, y: 20 });
    const out = g.end();
    expect(out?.find((e) => e.type === "rect")).toMatchObject({
      x: 10,
      y: 20,
      w: 40,
      h: 60,
      ink: "black",
    });
  });

  it("contraint un carré avec Maj", () => {
    const g = beginGesture(
      { tool: "ellipse", ink: "black", elements: [], newId: ids },
      { x: 0, y: 0 },
    );
    g.move({ x: 40, y: 10, shift: true });
    expect(g.end()?.[0]).toMatchObject({ w: 40, h: 40 });
  });

  it("ignore un clic sans glisser", () => {
    const g = beginGesture(
      { tool: "rect", ink: "black", elements: [], newId: ids },
      { x: 5, y: 5 },
    );
    expect(g.end()).toBeNull();
  });

  it("accroche la flèche et signale la forme visée pendant le geste", () => {
    const g = beginGesture(
      { tool: "arrow", ink: "black", elements: [rect, other], newId: ids },
      { x: 105, y: 40 },
    );
    g.move({ x: 295, y: 40 });
    expect(g.highlight()).toEqual(new Set(["r1", "r2"]));
    const arrow = g.end()?.find((e) => e.type === "arrow");
    expect(arrow).toMatchObject({ from: "r1", to: "r2" });
  });

  it("trace un trait libre avec la pression, simulée à la souris", () => {
    const g = beginGesture(
      { tool: "pen", ink: "red", elements: [], newId: ids },
      { x: 0, y: 0, pressure: 0.3 },
    );
    g.move({ x: 4, y: 4, pressure: 0.6 });
    g.move({ x: 8, y: 2, pressure: 0.7 });
    const stroke = g.end()?.[0];
    expect(stroke).toMatchObject({ type: "stroke", ink: "red" });
    expect(stroke?.type === "stroke" && stroke.points.map((p) => p[2])).toEqual(
      [0.3, 0.6, 0.7],
    );
  });

  it("gomme les éléments touchés, en une seule étape", () => {
    const g = beginGesture(
      { tool: "eraser", ink: "black", elements: [rect, other], newId: ids },
      { x: 10, y: 40 },
    );
    expect(g.highlight()).toEqual(new Set(["r1"]));
    g.move({ x: 300, y: 40 });
    expect(g.end()).toEqual([]);
  });
});

describe("hitElement", () => {
  it("touche le contour d'une forme, pas son intérieur vide", () => {
    expect(hitElement(rect, { x: 12, y: 40 })).toBe(true);
    expect(hitElement(rect, { x: 60, y: 40 })).toBe(false);
  });

  it("touche un texte dans son cadre", () => {
    const text: SketchElement = {
      id: "t",
      type: "text",
      ink: "black",
      x: 0,
      y: 0,
      w: 50,
      h: 20,
      text: "a",
    };
    expect(hitElement(text, { x: 25, y: 10 })).toBe(true);
  });
});

// Issue 990 : le choix des pointes s'applique au prochain tracé.
describe("pointes de la flèche tracée", () => {
  it("donne à la flèche les pointes choisies", () => {
    const g = beginGesture(
      {
        tool: "arrow",
        ink: "black",
        elements: [],
        newId: ids,
        arrowHeads: "none",
      },
      { x: 500, y: 300 },
    );
    g.move({ x: 600, y: 300 });
    expect(g.end()?.find((e) => e.type === "arrow")).toMatchObject({
      heads: "none",
    });
  });

  it("laisse la pointe par défaut sans choix", () => {
    const g = beginGesture(
      { tool: "arrow", ink: "black", elements: [], newId: ids },
      { x: 500, y: 300 },
    );
    g.move({ x: 600, y: 300 });
    const arrow = g.end()?.find((e) => e.type === "arrow");
    expect(arrow).toBeDefined();
    expect(arrow).not.toHaveProperty("heads");
  });
});
