import { describe, expect, it } from "vitest";

import { pastedHtmlForMeasure } from "./pasted-html";

// Collage HTML fabriqué à la main ou cassé (issue 807) : une suite de balises
// `<img` jamais fermées ne doit pas figer la webview. Avant la borne sur `<`,
// 200 Ko prenaient plusieurs secondes (croissance quadratique) ; le seuil large
// garde le test stable sur une machine lente.
const PATHOLOGICAL_SIZE = 200_000;
const MAX_MS = 500;

function elapsedMs(html: string): number {
  const start = performance.now();
  pastedHtmlForMeasure(html);
  return performance.now() - start;
}

describe("pastedHtmlForMeasure", () => {
  it("retire l'adresse data: d'une image et garde son texte alternatif", () => {
    expect(pastedHtmlForMeasure('<p>x</p><img src="data:a" alt="A">')).toBe(
      '<p>x</p><img alt="A">',
    );
  });

  it("saute une valeur entre guillemets qui contient < ou >", () => {
    expect(pastedHtmlForMeasure('<img alt="a < b > c" src="data:x">')).toBe(
      '<img alt="a < b > c">',
    );
  });

  it("reste linéaire sur une suite de <img jamais fermées", () => {
    const html = "<img ".repeat(PATHOLOGICAL_SIZE / 5);
    expect(elapsedMs(html)).toBeLessThan(MAX_MS);
  });

  it('reste linéaire sur une suite de <img a=" sans guillemet fermant', () => {
    const html = '<img a="'.repeat(PATHOLOGICAL_SIZE / 8);
    expect(elapsedMs(html)).toBeLessThan(MAX_MS);
  });
});
