import { describe, expect, it, vi } from "vitest";

import { linkLabelFont, textStyle } from "../diagram/paint";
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

// QA 0.10.0-18 (point 4) : un libellé de lien est mesuré dans la police et
// la taille où le style le dessine (Kalam 14 px au Tableau), sinon sa place
// réservée est trop étroite de 4 à 5 px.
describe("mesure des libellés de liens", () => {
  function fontsMeasured(look: Parameters<typeof layoutOptionsFor>[0]) {
    const fonts: string[] = [];
    const ctx = {
      font: "",
      measureText(this: { font: string }) {
        fonts.push(this.font);
        return { width: 10 };
      },
    };
    const spy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    layoutOptionsFor(look).measureLink("Audio et notes");
    spy.mockRestore();
    return fonts;
  }

  it("au Tableau, dans la police du détail", () => {
    expect(fontsMeasured({ style: "tableau", labelFont: "kalam" })).toEqual([
      linkLabelFont("tableau", textStyle("kalam")),
    ]);
    expect(linkLabelFont("tableau", textStyle("kalam"))).toMatch(/^400 14px /);
  });

  it("au Diagramme, en Geist 12 px", () => {
    expect(fontsMeasured({ style: "diagramme", labelFont: "geist" })).toEqual([
      linkLabelFont("diagramme", textStyle("geist")),
    ]);
    expect(linkLabelFont("diagramme", textStyle("geist"))).toMatch(
      /^400 12px /,
    );
  });
});
