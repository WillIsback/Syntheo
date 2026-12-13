import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";

// Durée moyenne d'un appel, répété jusqu'à dépasser 10 ms pour rester
// au-dessus du bruit de l'horloge.
function timeOf(run: () => void): number {
  let calls = 0;
  const start = performance.now();
  let elapsed = 0;
  do {
    run();
    calls++;
    elapsed = performance.now() - start;
  } while (elapsed < 10);
  return elapsed / calls;
}

// Rapport de durée entre une entrée de taille n et une de taille 8n : vers 8
// pour un temps linéaire, 64 pour un temps quadratique. Le seuil laisse un
// facteur 3 au bruit d'une CI chargée (mesures locales de 6,6 à 10,9) et reste
// loin d'un temps quadratique (59 à 66 avec l'ancienne règle des puces).
const MAX_GROWTH = 24;
// Issue 910 : un rapport de 29,9 sur un runner chargé, relance verte. Les
// deux tailles sont mesurées en alternance (une charge passagère touche les
// deux), et un rapport trop haut est remesuré : on garde le plus bas. Un
// temps quadratique dépasse le seuil à chaque reprise (test témoin plus bas).
const GROWTH_ROUNDS = 3;

function growthOf(small: () => void, large: () => void): number {
  small();
  large();
  let lowest = Number.POSITIVE_INFINITY;
  for (let round = 0; round < GROWTH_ROUNDS; round++) {
    let bestSmall = Number.POSITIVE_INFINITY;
    let bestLarge = Number.POSITIVE_INFINITY;
    for (let attempt = 0; attempt < 5; attempt++) {
      bestSmall = Math.min(bestSmall, timeOf(small));
      bestLarge = Math.min(bestLarge, timeOf(large));
    }
    lowest = Math.min(lowest, bestLarge / bestSmall);
    if (lowest < MAX_GROWTH) break;
  }
  return lowest;
}

function growth(
  convert: (input: string) => string,
  input: (n: number) => string,
  n: number,
) {
  const small = input(n);
  const large = input(8 * n);
  return growthOf(
    () => convert(small),
    () => convert(large),
  );
}

describe("mesure de croissance", () => {
  // Témoin : la mesure reste capable de voir un temps quadratique.
  it("détecte toujours un temps quadratique", () => {
    // Relit la suite depuis chaque caractère, comme l'ancienne règle des
    // puces.
    const quadratic = (text: string) => {
      let total = 0;
      for (let start = 0; start < text.length; start++) {
        for (let index = start; index < text.length; index++) {
          if (text.charCodeAt(index) === 122) total++;
        }
      }
      return total;
    };
    const small = "a".repeat(1_000);
    const large = "a".repeat(8_000);
    expect(
      growthOf(
        () => quadratic(small),
        () => quadratic(large),
      ),
    ).toBeGreaterThan(MAX_GROWTH);
  });
});

// Issue 807 : la règle des images balaye le texte en temps linéaire, y compris
// sur une image mal fermée qu'un bloc de code ou du code en ligne peut contenir.
describe("markdownToText et markdownToOrg : durée linéaire", () => {
  const cases: [string, (n: number) => string, number][] = [
    // Taille de départ de 20 000 : à 500, un appel durait moins de 0,1 ms et le
    // rapport mesuré sur un runner partagé est monté à 40 (CI, issue 807).
    [
      "blancs sans parenthèse fermante",
      (n) => `![a](${" \t".repeat(n / 2)}`,
      20_000,
    ],
    ["blancs au milieu de l'adresse", (n) => `![a](x${" ".repeat(n)}y)`, 2_000],
    ["« ![ » répété", (n) => "![".repeat(n / 2), 2_000],
    ["« ![a](< » répété", (n) => "![a](<".repeat(n / 6), 2_000],
    // Chevron fermé loin, sans titre ni « ) » derrière : chaque image ouverte
    // avant lui relisait la suite jusqu'à lui.
    [
      "« ![a](< » répété puis « >x) »",
      (n) => `${"![a](<".repeat(n / 6)}>x)`,
      2_000,
    ],
    [
      "« ![a](< » répété puis « >x »",
      (n) => `${"![a](<".repeat(n / 6)}>x`,
      2_000,
    ],
    ["titre ouvert répété", (n) => '![a](x "'.repeat(n / 8), 2_000],
    ["« [ » répété (règle des liens)", (n) => "[".repeat(n), 2_000],
    [
      "lien sans parenthèse fermante répété",
      (n) => "[a](x".repeat(n / 5),
      2_000,
    ],
    // Adresse de lien et balise de mention sautées par le repérage du code.
    ["« ]( » répété sans « ) »", (n) => "](x`".repeat(n / 4), 2_000],
    ["« ]( » répété puis « ) »", (n) => `${"](x`".repeat(n / 4)})`, 2_000],
    [
      "mention ouverte répétée",
      (n) => '<mention data-id="`'.repeat(n / 19),
      2_000,
    ],
    // Code en ligne non fermé, de longueurs variées : la recherche de sa
    // fermeture ne relit pas la suite depuis chaque ouverture.
    [
      "accents graves de longueurs variées",
      (n) =>
        Array.from(
          { length: n / 4 },
          (_, index) => `${"`".repeat((index % 50) + 1)} \\*`,
        ).join(""),
      2_000,
    ],
  ];

  // Les règles de puces et de numéros, propres au .txt, partent de chaque
  // début de ligne : une longue suite de lignes vides (paragraphes vides, bloc
  // de code) ne doit pas être relue depuis chacune d'elles.
  const textCases: [string, (n: number) => string, number][] = [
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
      expect(growth(markdownToText, input, n)).toBeLessThan(MAX_GROWTH);
    });

    it(`Org : ${label}`, () => {
      expect(growth(markdownToOrg, input, n)).toBeLessThan(MAX_GROWTH);
    });
  }

  for (const [label, input, n] of textCases) {
    it(`texte : ${label}`, () => {
      expect(growth(markdownToText, input, n)).toBeLessThan(MAX_GROWTH);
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
      markdownToOrg("![Plan](https://x.org/plan__v2__final.png) et **gras**"),
    ).toBe("[[https://x.org/plan__v2__final.png][Plan]] et *gras*");
  });

  it("ne rogne pas le texte alternatif d'une image en début de ligne", () => {
    expect(
      markdownToText(
        "![# Organigramme](attachment://o.png)\n![- Étape 1](attachment://e.png)\n![2. Suite](attachment://s.png)",
      ),
    ).toBe("# Organigramme\n- Étape 1\n2. Suite");
  });
});
