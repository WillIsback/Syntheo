import { describe, expect, it } from "vitest";

import { diagramFileSchema, layoutOptionsFor } from "./diagram-file";

// Issue 989 : la largeur d'un croquis agrandi va jusqu'à la mise en page,
// et reste avec le schéma.
describe("largeur du schéma", () => {
  it("passe à la mise en page", () => {
    expect(
      layoutOptionsFor({ style: "diagramme", labelFont: "geist", width: 900 })
        .width,
    ).toBe(900);
    expect(
      layoutOptionsFor({ style: "diagramme", labelFont: "geist" }).width,
    ).toBeUndefined();
  });

  it("est gardée dans le fichier du schéma", () => {
    const look = diagramFileSchema.shape.look.parse({
      style: "diagramme",
      labelFont: "geist",
      width: 900,
    });
    expect(look).toEqual({
      style: "diagramme",
      labelFont: "geist",
      width: 900,
    });
  });
});
