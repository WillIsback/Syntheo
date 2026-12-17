import { describe, expect, it } from "vitest";

import {
  MAX_SKETCH_ELEMENTS,
  MAX_STROKE_POINTS,
  parseSketchScene,
  type SketchSceneInput,
} from "./scene";

const scene: SketchSceneInput = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    { id: "r1", type: "rect", ink: "green", x: 30, y: 60, w: 160, h: 90 },
    {
      id: "t1",
      type: "text",
      ink: "green",
      x: 50,
      y: 80,
      text: "Postes testeurs",
      in: "r1",
    },
    { id: "r2", type: "rect", ink: "green", x: 340, y: 30, w: 280, h: 140 },
    {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 192,
      y1: 105,
      x2: 338,
      y2: 100,
      from: "r1",
      to: "r2",
    },
    { id: "e1", type: "ellipse", ink: "black", x: 300, y: 200, w: 120, h: 60 },
    {
      id: "s1",
      type: "stroke",
      ink: "red",
      size: 3,
      points: [
        [12.5, 40, 0.42],
        [14, 42, 0.5],
      ],
    },
  ],
};

describe("parseSketchScene", () => {
  it("accepte la scène de la spec", () => {
    expect(parseSketchScene(scene).success).toBe(true);
  });

  // Point 3 de la QA 0.10.0-5 (option A) : ce que le modèle a ajouté est
  // reporté dans le croquis, marqué ; un ajout supprimé est retenu.
  it("garde la marque des ajouts du modèle et les ajouts refusés", () => {
    const marked = {
      ...scene,
      declined: ["Relecture"],
      elements: [{ ...scene.elements[0], origin: "ajout" }],
    };
    const parsed = parseSketchScene(marked);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.declined).toEqual(["Relecture"]);
    expect(parsed.data?.elements[0]).toMatchObject({ origin: "ajout" });
  });

  it("refuse une encre inconnue", () => {
    const bad = { ...scene, elements: [{ ...scene.elements[0], ink: "blue" }] };
    expect(parseSketchScene(bad).success).toBe(false);
  });

  it("refuse un rattachement vers un élément absent", () => {
    const bad = {
      ...scene,
      elements: [
        {
          id: "t1",
          type: "text",
          ink: "green",
          x: 1,
          y: 1,
          text: "A",
          in: "zz",
        },
      ],
    };
    expect(parseSketchScene(bad).success).toBe(false);
  });

  it("refuse deux éléments de même identifiant", () => {
    const bad = { ...scene, elements: [scene.elements[0], scene.elements[0]] };
    expect(parseSketchScene(bad).success).toBe(false);
  });

  it("borne le nombre d'éléments et de points", () => {
    const many = Array.from({ length: MAX_SKETCH_ELEMENTS + 1 }, (_, i) => ({
      id: `e${i}`,
      type: "ellipse" as const,
      ink: "black" as const,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
    }));
    expect(parseSketchScene({ ...scene, elements: many }).success).toBe(false);
    const long = Array.from(
      { length: MAX_STROKE_POINTS + 1 },
      () => [1, 1, 0.5] as [number, number, number],
    );
    const stroke = {
      id: "s",
      type: "stroke",
      ink: "red",
      size: 3,
      points: long,
    };
    expect(parseSketchScene({ ...scene, elements: [stroke] }).success).toBe(
      false,
    );
  });

  it("refuse une version future", () => {
    expect(parseSketchScene({ ...scene, version: 2 }).success).toBe(false);
  });
});
