import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";

// Durée d'un appel : meilleure de plusieurs mesures, chacune répétée jusqu'à
// dépasser quelques millisecondes pour rester au-dessus du bruit de l'horloge.
function durationOf(run: () => void): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 5; attempt++) {
    let calls = 0;
    const start = performance.now();
    let elapsed = 0;
    do {
      run();
      calls++;
      elapsed = performance.now() - start;
    } while (elapsed < 5);
    best = Math.min(best, elapsed / calls);
  }
  return best;
}

// Rapport de durée entre une entrée de taille n et une de taille 4n : vers 4
// pour un temps linéaire, 16 pour un temps quadratique, 64 pour un cubique.
function growth(
  convert: (input: string) => string,
  input: (n: number) => string,
  n: number,
) {
  const small = input(n);
  const large = input(4 * n);
  convert(small);
  convert(large);
  return durationOf(() => convert(large)) / durationOf(() => convert(small));
}

// Issue 807 : la règle des images balaye le texte en temps linéaire, y compris
// sur une image mal fermée qu'un bloc de code ou du code en ligne peut contenir.
describe("markdownToText et markdownToOrg : durée linéaire", () => {
  const cases: [string, (n: number) => string, number][] = [
    [
      "blancs sans parenthèse fermante",
      (n) => `![a](${" \t".repeat(n / 2)}`,
      500,
    ],
    ["blancs au milieu de l'adresse", (n) => `![a](x${" ".repeat(n)}y)`, 2_000],
    ["« ![ » répété", (n) => "![".repeat(n / 2), 2_000],
    ["« ![a](< » répété", (n) => "![a](<".repeat(n / 6), 2_000],
    ["titre ouvert répété", (n) => '![a](x "'.repeat(n / 8), 2_000],
    ["« [ » répété (règle des liens)", (n) => "[".repeat(n), 2_000],
    [
      "lien sans parenthèse fermante répété",
      (n) => "[a](x".repeat(n / 5),
      2_000,
    ],
    // Les règles de puces et de numéros partent de chaque début de ligne : une
    // longue suite de lignes vides (paragraphes vides, bloc de code) ne doit
    // pas être relue depuis chacune d'elles.
    ["lignes vides", (n) => `a${"\n".repeat(n)}`, 2_000],
    ["lignes de blancs", (n) => " \n".repeat(n / 2), 2_000],
    [
      "image ouverte puis lignes vides",
      (n) => `![a](x${"\n".repeat(n)}`,
      2_000,
    ],
  ];

  for (const [label, input, n] of cases) {
    it(`texte : ${label}`, () => {
      expect(growth(markdownToText, input, n)).toBeLessThan(10);
    });

    it(`Org : ${label}`, () => {
      expect(growth(markdownToOrg, input, n)).toBeLessThan(10);
    });
  }
});

describe("markdownToText et markdownToOrg : limites de la règle des images", () => {
  it("ne prend pas pour une image un lien précédé d'un « ! » échappé", () => {
    // json2md écrit « Attention! » suivi d'un lien « Attention\![lien](…) ».
    expect(markdownToText("Attention\\![lien](https://exemple.org)")).toBe(
      "Attention!lien (https://exemple.org)",
    );
    expect(markdownToOrg("Attention\\![lien](https://exemple.org)")).toBe(
      "Attention\\![[https://exemple.org][lien]]",
    );
  });

  it("n'applique pas les règles de gras à l'adresse d'une image en Org", () => {
    expect(
      markdownToOrg("![Plan](attachment://plan__v2__final.png) et **gras**"),
    ).toBe("[[attachment://plan__v2__final.png][Plan]] et *gras*");
  });

  it("ne rogne pas le texte alternatif d'une image en début de ligne", () => {
    expect(
      markdownToText(
        "![# Organigramme](attachment://o.png)\n![- Étape 1](attachment://e.png)\n![2. Suite](attachment://s.png)",
      ),
    ).toBe("# Organigramme\n- Étape 1\n2. Suite");
  });
});
