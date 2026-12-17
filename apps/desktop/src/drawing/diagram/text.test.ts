import { describe, expect, it } from "vitest";

import { wrapLabel } from "./text";

// Mesure fictive : 10 px par caractère.
const measure = (text: string) => text.length * 10;

describe("wrapLabel", () => {
  it("garde un libellé court sur une ligne", () => {
    expect(wrapLabel("Postes testeurs", 200, measure)).toEqual([
      "Postes testeurs",
    ]);
  });

  it("coupe sur deux lignes au plus", () => {
    expect(wrapLabel("Relecture de la synthèse", 160, measure)).toEqual([
      "Relecture",
      "de la synthèse",
    ]);
  });

  it("ne laisse pas un petit mot en fin de ligne", () => {
    // « Accord de la » tiendrait sur 120 px, mais « de la » resterait en fin
    // de ligne : ces petits mots passent à la ligne suivante.
    expect(wrapLabel("Accord de la mairie", 120, measure)).toEqual([
      "Accord",
      "de la mairie",
    ]);
  });

  it("termine par une ellipse ce qui ne tient pas en deux lignes", () => {
    const lines = wrapLabel(
      "Mesurer la capacité du serveur interne avant la bêta",
      120,
      measure,
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]?.endsWith("…")).toBe(true);
    expect(measure(lines[1] ?? "")).toBeLessThanOrEqual(120);
  });

  it("coupe un mot trop long pour la largeur", () => {
    const lines = wrapLabel("Anticonstitutionnellement", 100, measure);
    expect(lines.every((line) => measure(line) <= 100)).toBe(true);
  });

  it("renvoie une liste vide pour un libellé vide", () => {
    expect(wrapLabel("   ", 100, measure)).toEqual([]);
  });
});

// Issue 991 : un retour à la ligne écrit par l'utilisateur est gardé.
describe("wrapLabel et lignes écrites", () => {
  it("garde chaque ligne écrite, même au-delà de deux", () => {
    expect(wrapLabel("Livraison\nmardi\nvendredi", 400, measure)).toEqual([
      "Livraison",
      "mardi",
      "vendredi",
    ]);
  });

  it("coupe encore une ligne écrite trop longue", () => {
    expect(wrapLabel("Relecture de la synthèse\nlundi", 160, measure)).toEqual([
      "Relecture",
      "de la synthèse",
      "lundi",
    ]);
  });
});
