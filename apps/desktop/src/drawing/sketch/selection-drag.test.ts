import { describe, expect, it } from "vitest";

import type { SketchElement } from "./scene";
import {
  beginSelectDrag,
  endSelectDrag,
  previewSelectDrag,
} from "./selection-drag";
import { linkStructure } from "./structure";

// Gestes de l'outil Sélection (spec Dessin § 11.2).
const scene = (): SketchElement[] =>
  linkStructure([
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
  ]);
const none = new Set<string>();

describe("gestes de sélection", () => {
  it("un clic choisit l'élément ; glisser le déplace d'un seul pas d'historique", () => {
    const elements = scene();
    const begun = beginSelectDrag(elements, none, { x: 100, y: 90 }, false);
    expect(begun.selected).toEqual(new Set(["a"]));

    const preview = previewSelectDrag(
      elements,
      begun.drag!,
      { x: 110, y: 95 },
      false,
    );
    expect(preview.hidden).toEqual(new Set(["a", "ta", "f"]));
    expect(preview.extra.find((e) => e.id === "a")).toMatchObject({
      x: 30,
      y: 45,
    });

    const end = endSelectDrag(
      elements,
      begun.drag!,
      { x: 110, y: 95 },
      false,
      begun.selected,
    );
    expect(end.elements?.find((e) => e.id === "a")).toMatchObject({
      x: 30,
      y: 45,
    });
    expect(end.selected).toEqual(new Set(["a"]));
  });

  it("un clic sans mouvement ne change pas le croquis", () => {
    const elements = scene();
    const begun = beginSelectDrag(elements, none, { x: 100, y: 90 }, false);
    const end = endSelectDrag(
      elements,
      begun.drag!,
      { x: 100, y: 90 },
      false,
      begun.selected,
    );
    expect(end.elements).toBeUndefined();
  });

  it("Maj + clic ajoute ou retire un élément", () => {
    const elements = scene();
    const added = beginSelectDrag(
      elements,
      new Set(["a"]),
      { x: 450, y: 90 },
      true,
    );
    expect(added.selected).toEqual(new Set(["a", "b"]));
    const removed = beginSelectDrag(
      elements,
      added.selected,
      { x: 450, y: 90 },
      true,
    );
    expect(removed.selected).toEqual(new Set(["a"]));
  });

  it("glisser dans le vide trace un rectangle de sélection", () => {
    const elements = scene();
    const begun = beginSelectDrag(
      elements,
      new Set(["b"]),
      { x: 5, y: 5 },
      false,
    );
    expect(begun.selected.size).toBe(0);
    const preview = previewSelectDrag(
      elements,
      begun.drag!,
      { x: 150, y: 120 },
      false,
    );
    expect(preview.marquee).toEqual({ x: 5, y: 5, w: 145, h: 115 });
    const end = endSelectDrag(
      elements,
      begun.drag!,
      { x: 150, y: 120 },
      false,
      begun.selected,
    );
    expect(end.selected).toEqual(new Set(["a", "ta"]));
  });

  it("la poignée d'une forme seule la redimensionne", () => {
    const elements = scene();
    const begun = beginSelectDrag(
      elements,
      new Set(["a"]),
      { x: 120, y: 100 },
      false,
    );
    expect(begun.drag).toMatchObject({ kind: "resize", id: "a", corner: "se" });
    const end = endSelectDrag(
      elements,
      begun.drag!,
      { x: 220, y: 160 },
      false,
      begun.selected,
    );
    expect(end.elements?.find((e) => e.id === "a")).toMatchObject({
      w: 200,
      h: 120,
    });
  });

  // QA de l'alpha 0.10.0-3 : Maj enfoncée avant de saisir la poignée
  // (pour garder les proportions) retirait la forme de la sélection.
  it("Maj sur une poignée redimensionne en gardant les proportions", () => {
    const elements = scene();
    const begun = beginSelectDrag(
      elements,
      new Set(["a"]),
      { x: 120, y: 100 },
      true,
    );
    expect([...begun.selected]).toEqual(["a"]);
    expect(begun.drag).toMatchObject({ kind: "resize", id: "a", corner: "se" });
  });
});
