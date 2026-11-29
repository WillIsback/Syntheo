import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

// Issue 804, revue de la suite : formes où la lecture ligne à ligne se
// trompait. La sortie attendue est celle du lot d'avant la reprise (ligne
// vide, pas de réindentation) quand la reprise ne fait pas mieux.
function summarize(text: string): JSONContent[] | undefined {
  return replaceImageMarkers(
    md2json(isolateImageMarkers(text), { stripRemoteImages: true }),
    ["a.png", "b.png"],
  ).content;
}

function images(nodes: JSONContent[] | undefined): number {
  return (nodes ?? []).filter((node) => node.type === "image").length;
}

function codeTexts(nodes: JSONContent[] | undefined): string[] {
  const found: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "codeBlock") {
      found.push((node.content ?? []).map((child) => child.text).join(""));
      return;
    }
    for (const child of node.content ?? []) walk(child);
  };
  for (const node of nodes ?? []) walk(node);
  return found;
}

describe("isolateImageMarkers, citation racine après une citation d'élément", () => {
  it("opens a root quote instead of continuing the quote of the item", () => {
    for (const [input, output] of [
      ["- > ***\n  > 100. x\n>[Image 1]", "- > ***\n  > 100. x\n>\n>[Image 1]"],
      ["- [r]:\n  > 100. x\n>[Image 1]", "- [r]:\n  > 100. x\n>\n>[Image 1]"],
      ["1. \n   > 10. x\n>   [Image 1]", "1. \n   > 10. x\n>\n>   [Image 1]"],
      [
        "- 1. bfs\n  2. bft\n  > 100. x\n>[Image 1]",
        "- 1. bfs\n  2. bft\n  > 100. x\n>\n>[Image 1]",
      ],
    ] as const) {
      expect(isolateImageMarkers(input)).toBe(output);
      expect(images(summarize(input))).toBe(1);
      expect(codeTexts(summarize(input))).toEqual([]);
    }
  });

  it("does not open a paragraph in an empty quote of an item", () => {
    const input = "1. > \nsuite\n10. Étape\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "1. > \nsuite\n10. Étape\n\n[Image 1]",
    );
    expect(images(summarize(input))).toBe(1);
  });

  it("does not read a quoted line as the address of a link definition", () => {
    const input = "[r]:\n> q\nsuite\n10. Étape\n    [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "[r]:\n> q\nsuite\n10. Étape\n\n    [Image 1]",
    );
    expect(images(summarize(input))).toBe(1);
  });
});

describe("isolateImageMarkers, soulignement sous un repère", () => {
  it("keeps as code the indented marker under a dash underline", () => {
    for (const [input, output] of [
      [
        "[Image]\n-\n    [Image 1]\nSuite",
        "[Image]\n\n-\n\n    [Image 1]\nSuite",
      ],
      [
        "Texte\n-\n[Image 1]\n-\n    [Image 1]",
        "Texte\n-\n\n[Image 1]\n\n-\n\n    [Image 1]",
      ],
    ] as const) {
      expect(isolateImageMarkers(input)).toBe(output);
      expect(codeTexts(summarize(input))).toEqual(["[Image 1]"]);
    }
  });
});

describe("isolateImageMarkers, code du texte d'origine gardé", () => {
  it("keeps the code after a nested quote and after an empty item", () => {
    for (const [input, code] of [
      ["   > > 10. x\n>     >[Image 1]\n>    ===\n      - code", "  - code"],
      ["-\n\t[Image 1]\nSuite\n     >\t\t    code", "     code"],
    ] as const) {
      expect(codeTexts(summarize(input))).toEqual([code]);
    }
  });

  it("does not isolate a marker whose next line would become code", () => {
    for (const input of [
      ">\t\\[Image 1\\]\n\tafc",
      "> \t[Image 2]\n       - ```-",
      ">> \t[Image 2]\n> >     - - -",
    ]) {
      expect(isolateImageMarkers(input)).toBe(input);
      expect(codeTexts(summarize(input))).toEqual([]);
    }
  });
});

describe("isolateImageMarkers, sortie vérifiée sur le rendu", () => {
  it("keeps the lot output when the line reading loses an image", () => {
    const input = "   > * ```bash\n    > > 10. code\n  > [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "   > * ```bash\n    > > 10. code\n  >\n  > [Image 1]",
    );
    expect(images(summarize(input))).toBe(1);
  });

  it("keeps the lot output when isolating would split inline code", () => {
    const input = "- `a\n\t[Image 1]\n  b`";
    expect(isolateImageMarkers(input)).toBe(input);
  });
});

describe("isolateImageMarkers, une entrée par règle (suite)", () => {
  it("gives an empty item a content column of one space past the bullet", () => {
    // Avec la largeur des blancs, la colonne serait 4 : le repère à six
    // espaces ne serait plus du code dans l'élément.
    const input = "-   \n      [Image 1]\nSuite";
    expect(isolateImageMarkers(input)).toBe(input);
  });

  it("counts a tab after the bullet up to the next tab stop", () => {
    // La tabulation mène le contenu à la colonne 4 : le repère à deux
    // espaces continue l'élément par paresse.
    expect(isolateImageMarkers("-\ttexte\n  [Image 1]")).toBe(
      "-\ttexte\n\n    [Image 1]",
    );
  });

  it("does not read the address of a link definition as a paragraph", () => {
    // L'adresse seule sur sa ligne n'ouvre pas de paragraphe : le repère
    // n'est pas une continuation paresseuse de l'élément.
    expect(isolateImageMarkers("- [r]:\n  /u\n[Image 1]")).toBe(
      "- [r]:\n  /u\n\n[Image 1]",
    );
  });

  it("opens a root quote left of the quote of an item", () => {
    expect(isolateImageMarkers("- x\n  > 1. y\n> [Image 1]")).toBe(
      "- x\n  > 1. y\n>\n> [Image 1]",
    );
  });

  it("leaves code the marker under an item holding an empty quote", () => {
    // Sans paragraphe ouvert, le repère moins indenté que le contenu de
    // l'élément le ferme : à quatre colonnes de la marge, c'est du code.
    const input = "  2. >\n    [Image 1]";
    expect(isolateImageMarkers(input)).toBe(input);
    expect(codeTexts(summarize(input))).toEqual(["[Image 1]"]);
  });

  it("does not take a quoted line as the address of a link definition", () => {
    expect(isolateImageMarkers("[r]:\n> [Image]")).toBe("[r]:\n>\n> [Image]");
  });

  it("keeps as code a line that closed a nested quote after a lazy marker", () => {
    const input = "> > 10. x\n> > [Image 1]\nsuite\n      - a";
    expect(isolateImageMarkers(input)).toBe(
      "> > 10. x\n> >\n> >     [Image 1]\n> >\nsuite\n\n      - a",
    );
    expect(codeTexts(summarize(input))).toEqual(["  - a"]);
  });
});
