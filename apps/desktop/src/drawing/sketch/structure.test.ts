import { describe, expect, it } from "vitest";

import type { SketchElement } from "./scene";
import { describeSketch, linkStructure } from "./structure";

const r1: SketchElement = {
  id: "r1",
  type: "rect",
  ink: "green",
  x: 30,
  y: 60,
  w: 160,
  h: 90,
};
const r2: SketchElement = {
  id: "r2",
  type: "rect",
  ink: "green",
  x: 340,
  y: 30,
  w: 280,
  h: 140,
};
const inner: SketchElement = {
  id: "r3",
  type: "rect",
  ink: "green",
  x: 360,
  y: 60,
  w: 100,
  h: 60,
};

describe("linkStructure", () => {
  it("accroche une flèche aux formes de ses extrémités, à 12 px près", () => {
    const arrow: SketchElement = {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 195,
      y1: 105,
      x2: 330,
      y2: 100,
    };
    const [out] = linkStructure([r1, r2, arrow]).filter((e) => e.id === "a1");
    expect(out).toMatchObject({ from: "r1", to: "r2" });
  });

  it("n'accroche pas une extrémité trop loin", () => {
    const arrow: SketchElement = {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 230,
      y1: 105,
      x2: 300,
      y2: 100,
    };
    const out = linkStructure([r1, r2, arrow]).find((e) => e.id === "a1");
    expect(out).not.toHaveProperty("from");
    expect(out).not.toHaveProperty("to");
  });

  it("préfère la plus petite forme pour une extrémité dans deux formes", () => {
    const arrow: SketchElement = {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 100,
      y1: 100,
      x2: 400,
      y2: 90,
    };
    const out = linkStructure([r1, r2, inner, arrow]).find(
      (e) => e.id === "a1",
    );
    expect(out).toMatchObject({ from: "r1", to: "r3" });
  });

  it("rattache un texte à la plus petite forme qui contient son centre", () => {
    const text: SketchElement = {
      id: "t1",
      type: "text",
      ink: "green",
      x: 370,
      y: 80,
      w: 60,
      h: 18,
      text: "Synthèse",
    };
    const out = linkStructure([r2, inner, text]).find((e) => e.id === "t1");
    expect(out).toMatchObject({ in: "r3" });
  });

  it("fait d'un texte posé près d'une flèche son libellé", () => {
    const arrow: SketchElement = {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 200,
      y1: 100,
      x2: 330,
      y2: 100,
    };
    const text: SketchElement = {
      id: "t2",
      type: "text",
      ink: "black",
      x: 240,
      y: 76,
      w: 60,
      h: 16,
      text: "audio",
    };
    const out = linkStructure([arrow, text]);
    expect(out.find((e) => e.id === "a1")).toMatchObject({ label: "t2" });
    expect(out.find((e) => e.id === "t2")).not.toHaveProperty("in");
  });

  it("retire une accroche devenue fausse (forme gommée)", () => {
    const arrow: SketchElement = {
      id: "a1",
      type: "arrow",
      ink: "black",
      x1: 195,
      y1: 105,
      x2: 330,
      y2: 100,
      from: "zz",
      to: "r2",
    };
    const out = linkStructure([r2, arrow]).find((e) => e.id === "a1");
    expect(out).not.toHaveProperty("from");
    expect(out).toMatchObject({ to: "r2" });
  });
});

describe("describeSketch", () => {
  it("résume les textes du croquis pour le texte alternatif", () => {
    const texts: SketchElement[] = [
      {
        id: "t1",
        type: "text",
        ink: "green",
        x: 0,
        y: 0,
        text: "Postes testeurs",
      },
      {
        id: "t2",
        type: "text",
        ink: "green",
        x: 0,
        y: 0,
        text: "Serveur interne",
      },
    ];
    expect(describeSketch(texts)).toEqual([
      "Postes testeurs",
      "Serveur interne",
    ]);
  });

  it("garde au plus 6 textes, sans doublon ni vide", () => {
    const texts: SketchElement[] = [
      "A",
      "B",
      "A",
      " ",
      "C",
      "D",
      "E",
      "F",
      "G",
    ].map((text, i) => ({
      id: `t${i}`,
      type: "text",
      ink: "black",
      x: 0,
      y: 0,
      text,
    }));
    expect(describeSketch(texts)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });
});
