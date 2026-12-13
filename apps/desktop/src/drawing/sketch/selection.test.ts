import { describe, expect, it } from "vitest";

import type { SketchElement } from "./scene";
import {
  boundsOf,
  deleteElements,
  hitHandle,
  moveElements,
  pickElement,
  recolorElements,
  setArrowHeads,
  resizeShape,
  selectInBox,
} from "./selection";
import { linkStructure } from "./structure";

// Outil Sélection (spec Dessin § 11.2) : choisir, déplacer (les flèches
// accrochées suivent), supprimer, redimensionner, recolorer.

const scene = (): SketchElement[] =>
  linkStructure([
    { id: "cadre", type: "rect", ink: "black", x: 0, y: 0, w: 300, h: 200 },
    { id: "a", type: "rect", ink: "green", x: 20, y: 40, w: 100, h: 60 },
    {
      id: "ta",
      type: "text",
      ink: "green",
      x: 30,
      y: 60,
      w: 40,
      h: 20,
      text: "Atlas",
    },
    { id: "b", type: "rect", ink: "green", x: 400, y: 40, w: 100, h: 60 },
    { id: "f", type: "arrow", ink: "black", x1: 120, y1: 70, x2: 400, y2: 70 },
    {
      id: "s",
      type: "stroke",
      ink: "red",
      size: 2,
      points: [
        [600, 10, 0.5],
        [640, 30, 0.5],
      ],
    },
  ]);

const byId = (elements: SketchElement[], id: string) =>
  elements.find((e) => e.id === id)!;

describe("choisir", () => {
  it("prend l'élément sous le pointeur, le plus petit quand on clique dans une forme", () => {
    const elements = scene();
    expect(pickElement(elements, { x: 40, y: 70 })?.id).toBe("ta");
    expect(pickElement(elements, { x: 100, y: 90 })?.id).toBe("a");
    expect(pickElement(elements, { x: 250, y: 150 })?.id).toBe("cadre");
    expect(pickElement(elements, { x: 250, y: 70 })?.id).toBe("f");
    expect(pickElement(elements, { x: 900, y: 900 })).toBeUndefined();
  });

  it("le rectangle de sélection prend ce qui est entièrement dedans", () => {
    expect(selectInBox(scene(), { x: 10, y: 30, w: 130, h: 80 })).toEqual(
      new Set(["a", "ta"]),
    );
  });
});

describe("déplacer", () => {
  it("une forme emporte ses textes, et la flèche accrochée la suit", () => {
    const moved = moveElements(scene(), new Set(["a"]), 10, 5);
    expect(boundsOf(byId(moved, "a"))).toMatchObject({ x: 30, y: 45 });
    expect(byId(moved, "ta")).toMatchObject({ x: 40, y: 65, in: "a" });
    expect(byId(moved, "f")).toMatchObject({
      x1: 130,
      y1: 75,
      x2: 400,
      y2: 70,
      from: "a",
      to: "b",
    });
    expect(byId(moved, "b")).toMatchObject({ x: 400, y: 40 });
  });

  it("un cadre emporte les formes qu'il contient", () => {
    const moved = moveElements(scene(), new Set(["cadre"]), 0, 100);
    expect(byId(moved, "a")).toMatchObject({ y: 140 });
    expect(byId(moved, "ta")).toMatchObject({ y: 160 });
    expect(byId(moved, "f")).toMatchObject({ y1: 170, y2: 70 });
  });
});

describe("supprimer", () => {
  it("retire la forme et ses textes ; la flèche accrochée devient libre", () => {
    const left = deleteElements(scene(), new Set(["a"]));
    expect(left.map((e) => e.id)).toEqual(["cadre", "b", "f", "s"]);
    const outside = deleteElements(scene(), new Set(["b"]));
    const arrow = byId(outside, "f");
    expect(arrow).toMatchObject({ from: "a" });
    expect(arrow).not.toHaveProperty("to");
  });
});

describe("redimensionner", () => {
  it("tire un coin, garde le coin opposé, et les flèches accrochées suivent", () => {
    const resized = resizeShape(scene(), "a", "se", { x: 220, y: 160 }, false);
    expect(boundsOf(byId(resized, "a"))).toEqual({
      x: 20,
      y: 40,
      w: 200,
      h: 120,
    });
    expect(byId(resized, "f")).toMatchObject({ x1: 220, y1: 100, from: "a" });
    expect(byId(resized, "ta")).toMatchObject({ in: "a" });
  });

  it("Maj garde les proportions ; une forme ne passe pas sous 8 px", () => {
    const ratio = resizeShape(scene(), "a", "se", { x: 220, y: 60 }, true);
    expect(boundsOf(byId(ratio, "a"))).toEqual({
      x: 20,
      y: 40,
      w: 200,
      h: 120,
    });
    const tiny = resizeShape(scene(), "a", "nw", { x: 500, y: 500 }, false);
    expect(boundsOf(byId(tiny, "a"))).toMatchObject({ w: 8, h: 8 });
  });

  it("trouve la poignée sous le pointeur", () => {
    const box = { x: 20, y: 40, w: 100, h: 60 };
    expect(hitHandle(box, { x: 121, y: 99 })).toBe("se");
    expect(hitHandle(box, { x: 19, y: 41 })).toBe("nw");
    expect(hitHandle(box, { x: 70, y: 70 })).toBeNull();
  });
});

// QA de l'alpha 0.10.0-3 : recolorer une forme laissait son texte dans
// l'ancienne encre ; le libellé d'une flèche suit aussi la flèche.
it("recolore aussi le texte d'une forme recolorée", () => {
  const recolored = recolorElements(scene(), new Set(["a"]), "red");
  expect(byId(recolored, "ta").ink).toBe("red");
  expect(byId(recolored, "cadre").ink).toBe("black");
});

it("recolore la sélection", () => {
  const recolored = recolorElements(scene(), new Set(["a", "s"]), "ochre");
  expect(byId(recolored, "a").ink).toBe("ochre");
  expect(byId(recolored, "s").ink).toBe("ochre");
  expect(byId(recolored, "b").ink).toBe("green");
});

// Issue 990 : le choix des pointes s'applique aux flèches sélectionnées.
describe("setArrowHeads", () => {
  it("change les pointes des seules flèches sélectionnées", () => {
    const elements: SketchElement[] = [
      { id: "a", type: "arrow", ink: "black", x1: 0, y1: 0, x2: 50, y2: 0 },
      { id: "b", type: "arrow", ink: "black", x1: 0, y1: 9, x2: 50, y2: 9 },
      { id: "r", type: "rect", ink: "black", x: 0, y: 40, w: 20, h: 20 },
    ];
    const out = setArrowHeads(elements, new Set(["a", "r"]), "both");
    expect(out.find((e) => e.id === "a")).toMatchObject({ heads: "both" });
    expect(out.find((e) => e.id === "b")).not.toHaveProperty("heads");
    expect(out.find((e) => e.id === "r")).toEqual(elements[2]);
  });
});
