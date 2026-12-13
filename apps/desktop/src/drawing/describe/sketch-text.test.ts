import { describe, expect, it } from "vitest";

import type { SketchElement, SketchScene } from "../sketch/scene";
import { describeSketchForModel, formatSketchDescription } from "./sketch-text";

function scene(elements: SketchElement[]): SketchScene {
  return { version: 1, width: 680, height: 400, elements };
}

const rect = (id: string, x: number, y: number, w: number, h: number) =>
  ({ id, type: "rect", ink: "green", x, y, w, h }) as const;

const text = (id: string, value: string, x: number, y: number, inId?: string) =>
  ({
    id,
    type: "text",
    ink: "green",
    x,
    y,
    text: value,
    ...(inId ? { in: inId } : {}),
  }) as const;

describe("description du croquis pour le modèle (§ 4.1)", () => {
  it("décrit formes, contenance, flèches, textes libres et traits", () => {
    const { lines, strokes } = describeSketchForModel(
      scene([
        rect("a", 20, 100, 140, 70),
        text("ta", "Postes testeurs", 30, 110, "a"),
        text("tb", "2 / service", 30, 140, "a"),
        rect("b", 300, 60, 300, 200),
        rect("c", 320, 120, 100, 60),
        text("tc", "transcription", 330, 130, "c"),
        rect("d", 460, 120, 100, 60),
        text("td", "synthèse", 470, 130, "d"),
        text("tl", "audio + notes", 180, 115),
        {
          id: "f1",
          type: "arrow",
          ink: "green",
          x1: 160,
          y1: 130,
          x2: 300,
          y2: 130,
          from: "a",
          to: "b",
          label: "tl",
        },
        {
          id: "f2",
          type: "arrow",
          ink: "red",
          x1: 300,
          y1: 220,
          x2: 160,
          y2: 160,
          from: "b",
          to: "a",
        },
        text("tq", "capacité ?", 400, 20),
        {
          id: "s1",
          type: "stroke",
          ink: "green",
          size: 3,
          points: [[10, 10, 0.5]],
        },
        {
          id: "s2",
          type: "stroke",
          ink: "red",
          size: 3,
          points: [[12, 12, 0.5]],
        },
      ]),
    );
    expect(lines).toEqual([
      "rectangle r1 « Postes testeurs », « 2 / service »",
      "rectangle r2, contient r3 et r4",
      "rectangle r3 « transcription »",
      "rectangle r4 « synthèse »",
      "flèche r1 → r2 « audio + notes »",
      "flèche rouge r2 → r1",
      "texte « capacité ? » au-dessus de r2",
      "2 traits libres",
    ]);
    expect(strokes).toBe(2);
  });

  it("nomme les ellipses, les encres et les flèches sans attache", () => {
    const { lines } = describeSketchForModel(
      scene([
        { id: "o", type: "ellipse", ink: "ochre", x: 0, y: 0, w: 80, h: 40 },
        text("t", "Idée", 10, 10, "o"),
        {
          id: "f",
          type: "arrow",
          ink: "black",
          x1: 80,
          y1: 20,
          x2: 300,
          y2: 20,
          from: "o",
        },
        {
          id: "g",
          type: "arrow",
          ink: "green",
          x1: 400,
          y1: 20,
          x2: 500,
          y2: 20,
        },
        text("x", "seul", 600, 300),
      ]),
    );
    expect(lines).toEqual([
      "ellipse o1 ocre « Idée »",
      "flèche noire depuis o1",
      "flèche isolée",
      "texte « seul » à droite de o1",
    ]);
  });

  // Issue 987 (a) : la description vise ce que vise le squelette
  // (aimedAt) : un bout non accroché près d'une forme, ou dans un cadre.
  it("rattache un bout non accroché à la forme visée, comme le squelette", () => {
    const arrow = (
      id: string,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
    ) => ({ id, type: "arrow", ink: "green", x1, y1, x2, y2 }) as const;
    const { lines } = describeSketchForModel(
      scene([
        rect("a", 0, 0, 100, 50),
        rect("b", 300, 0, 100, 50),
        rect("cadre", 0, 150, 400, 200),
        rect("c", 20, 200, 100, 50),
        arrow("f", 110, 25, 290, 25),
        arrow("g", 350, 60, 300, 300),
      ]),
    );
    expect(lines).toContain("flèche r1 → r2");
    expect(lines).toContain("flèche r2 → r3");
  });

  // Issue 991 : les lignes écrites passent telles quelles ; les espaces en
  // trop et les lignes vides sont retirés.
  it("garde les lignes écrites et ignore les textes vides", () => {
    const { lines } = describeSketchForModel(
      scene([
        text("a", "  deux \n\n  lignes  ", 0, 0),
        text("b", "  \n ", 0, 50),
      ]),
    );
    expect(lines).toEqual(["texte « deux\nlignes »"]);
  });

  it("borne la description d'un très grand croquis", () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      rect(`r${i}`, i * 30, 0, 20, 20),
    );
    const { lines } = describeSketchForModel(scene(many));
    expect(lines).toHaveLength(81);
    expect(lines[lines.length - 1]).toBe("… 40 éléments de plus");
  });

  it("est vide pour un croquis vide", () => {
    expect(describeSketchForModel(scene([])).lines).toEqual([]);
  });

  it("forme le bloc joint au repère de l'image", () => {
    expect(
      formatSketchDescription("[Image 2]", ["rectangle r1", "1 trait libre"]),
    ).toBe(
      "[Image 2] (croquis de l'utilisateur ; éléments dessinés :\n- rectangle r1\n- 1 trait libre)",
    );
    expect(formatSketchDescription("[Image 1]", [])).toBe(
      "[Image 1] (croquis de l'utilisateur, vide)",
    );
  });

  it("rattache une flèche libre aux textes libres proches de ses bouts", () => {
    const { lines } = describeSketchForModel(
      scene([
        text("a", "Bibliothèque", 40, 40),
        text("b", "Écoles", 300, 40),
        {
          id: "f",
          type: "arrow",
          ink: "green",
          x1: 150,
          y1: 50,
          x2: 290,
          y2: 50,
        },
        {
          id: "g",
          type: "arrow",
          ink: "green",
          x1: 400,
          y1: 300,
          x2: 600,
          y2: 300,
        },
      ]),
    );
    expect(lines).toEqual([
      "flèche « Bibliothèque » → « Écoles »",
      "flèche isolée",
      "texte « Bibliothèque »",
      "texte « Écoles »",
    ]);
  });
});

// Issue 990 : un trait sans pointe reste une liaison, sans sens.
describe("pointes des flèches dans la description", () => {
  const line = (heads: "none" | "both") =>
    describeSketchForModel(
      scene([
        rect("a", 20, 20, 100, 50),
        rect("b", 300, 20, 100, 50),
        {
          id: "f",
          type: "arrow",
          ink: "green",
          x1: 120,
          y1: 45,
          x2: 300,
          y2: 45,
          from: "a",
          to: "b",
          heads,
        },
      ]),
    ).lines;

  it("décrit un trait sans pointe comme une liaison sans sens", () => {
    expect(line("none")).toContain("trait r1 — r2 (liaison sans sens)");
  });

  it("décrit une flèche à deux pointes", () => {
    expect(line("both")).toContain("flèche double r1 ↔ r2");
  });
});
