import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import { isolateLikeBase } from "./summary-image-base-isolate";
import { isolateLikeLot, keepOrFallBack } from "./summary-image-fallback";
import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

// Issue 804, revue de la suite : formes où la lecture ligne à ligne se
// trompait. La sortie attendue est celle d'une des prépasses de référence
// (base du lot, ou lot d'avant la reprise) quand la reprise ne fait pas
// mieux.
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

  it("falls back on the lot output when isolating would make the next line code", () => {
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

// Entrées de la revue de la suite : la base du lot réindente le repère
// collé sous un élément de liste, le filet ne doit jamais rendre moins bien
// qu'elle.
const ALIGNED =
  "- Point\n[Image 1]\n      avec une suite alignée\n\n- Autre\n[Image 2]\n    - sous-point";
const ALIGNED_BASE =
  "- Point\n\n  [Image 1]\n\n      avec une suite alignée\n\n- Autre\n\n  [Image 2]\n\n    - sous-point";
const ALIGNED_LOT =
  "- Point\n\n[Image 1]\n\n      avec une suite alignée\n\n- Autre\n\n[Image 2]\n\n    - sous-point";
const DEEP =
  "- point\n[Image 2]\n- suite\n\n> 1) x y\n        suite\n>     [Image 1]\n      fin";
const DEEP_BASE =
  "- point\n\n  [Image 2]\n\n- suite\n\n> 1) x y\n        suite\n>     [Image 1]\n      fin";
const DEEP_LOT =
  "- point\n\n[Image 2]\n\n- suite\n\n> 1) x y\n        suite\n>     [Image 1]\n      fin";

describe("isolateImageMarkers, jamais moins bien que la base du lot", () => {
  it("keeps the reindented markers when the lot makes the same line code", () => {
    expect(isolateImageMarkers(ALIGNED)).toBe(ALIGNED_BASE);
    const nodes = summarize(ALIGNED);
    // « avec une suite alignée » est du code dans le premier élément, comme
    // dans la base ; « - sous-point » reste une sous-liste.
    expect(codeTexts(nodes)).toEqual(["avec une suite alignée"]);
    expect(nodes?.[0].content?.[1].content?.[1].type).toBe("bulletList");
    expect(images(nodes)).toBe(2);
  });

  it("falls back on the base output, which keeps the list whole", () => {
    expect(isolateImageMarkers(DEEP)).toBe(DEEP_BASE);
    const nodes = summarize(DEEP);
    expect(nodes?.[0].type).toBe("bulletList");
    expect(nodes?.[0].content).toHaveLength(2);
    expect(images(nodes)).toBe(1);
    expect(codeTexts(nodes)).toEqual([]);
  });

  it("does not reject the base for a second citation the lot keeps in a cell", () => {
    // La base pose les images 1 et 2 ; celle d'avant la reprise garde une
    // seconde citation du rang 1 dans la cellule, qui ne pose rien de plus,
    // mais fait du code de « [Image 2] » et de « suite ».
    const input =
      "[Image 1]\n\n  1. Point\n    [Image 2]\n     suite\n| a | b |\n|---|---|\n| [Image 1] | c |";
    const base =
      "[Image 1]\n\n  1. Point\n\n     [Image 2]\n\n     suite\n| a | b |\n|---|---|\n| [Image 1] | c |";
    expect(isolateImageMarkers(input)).toBe(base);
    expect(images(summarize(input))).toBe(2);
    expect(codeTexts(summarize(input))).toEqual([]);
  });

  it("keeps the code of the lot that the base makes text after moving it", () => {
    // La ligne « [image 2] » est du code dans le texte d'origine ; la
    // prépasse d'avant la reprise la garde en code, décalée de deux colonnes,
    // et pose l'image 2 ; la base en fait du texte et ne pose rien.
    const input = "* e\n[Image]\n)\n    - ```\n      [image 2]\n[Image 2][]()";
    expect(isolateImageMarkers(input)).toBe(
      "* e\n\n[Image]\n\n)\n    - ```\n\n      [image 2]\n\n[Image 2][]()",
    );
    expect(codeTexts(summarize(input))).toEqual(["  [image 2]"]);
    expect(images(summarize(input))).toBe(1);
  });

  it("does not take the base that makes text of code the lot only moves", () => {
    // « [Image] » est du code en ligne dans le texte d'origine : la
    // prépasse d'avant la reprise le garde en code (bloc décalé d'une
    // colonne), la base en fait du texte.
    const input = "  10. `\n     [Image]\n`";
    expect(isolateImageMarkers(input)).toBe("  10. `\n\n     [Image]\n\n`");
    expect(codeTexts(summarize(input))).toEqual([" [Image]"]);
  });

  it("checks the kept output against the base too", () => {
    // La sortie gardée vaut celle du lot (« [Image 3] » à la racine, « a b »
    // en code) : elle passe contre le lot, pas contre la base.
    expect(isolateImageMarkers("  2. > [Image]\n[Image 3]\n     a b")).toBe(
      "  2. > [Image]\n\n     [Image 3]\n\n     a b",
    );
  });

  it("keeps the first of two citations of the same rank", () => {
    const input =
      "   > * ```bash\n    > > 10. code\n  > [Image 1]\n\nTexte\n\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "   > * ```bash\n    > > 10. code\n  >\n  > [Image 1]\n\nTexte\n\n[Image 1]",
    );
    expect(summarize(input)?.map((node) => node.type)).toEqual([
      "blockquote",
      "image",
      "paragraph",
    ]);
  });
});

describe("keepOrFallBack, une entrée par règle", () => {
  it("keeps an output that loses nothing", () => {
    expect(keepOrFallBack("Texte\n[Image 1]", "Texte\n\n[Image 1]\n")).toBe(
      "Texte\n\n[Image 1]\n",
    );
  });

  it("falls back when a marker of the references is lost", () => {
    expect(keepOrFallBack("Texte\n[Image 1]", "Texte\n[Image 1]\n")).toBe(
      "Texte\n\n[Image 1]",
    );
  });

  it("counts the citations of a rank", () => {
    const input = "Texte\n[Image 1]\n\n[Image 1]";
    expect(keepOrFallBack(input, `${input}\n`)).toBe(
      "Texte\n\n[Image 1]\n\n[Image 1]",
    );
  });

  it("falls back when a line of code becomes text or changes indentation", () => {
    const input = "Texte\n[Image 1]\n\n    code";
    const fallback = "Texte\n\n[Image 1]\n\n    code";
    expect(keepOrFallBack(input, "Texte\n\n[Image 1]\n\ncode")).toBe(fallback);
    expect(keepOrFallBack(input, "Texte\n\n[Image 1]\n\n     code")).toBe(
      fallback,
    );
  });

  it("falls back when a line of text becomes code", () => {
    expect(
      keepOrFallBack(
        "Texte\n[Image 1]\nSuite",
        "Texte\n\n[Image 1]\n\n    Suite",
      ),
    ).toBe("Texte\n\n[Image 1]\n\nSuite");
  });

  it("compares text made code by a reference without its indentation", () => {
    expect(keepOrFallBack(ALIGNED, ALIGNED_BASE)).toBe(ALIGNED_BASE);
  });

  it("falls back on the base output when the kept output loses what it has", () => {
    // La sortie du lot passe contre elle-même mais fait du code de
    // « - sous-point », une sous-liste dans la base.
    expect(keepOrFallBack(ALIGNED, ALIGNED_LOT)).toBe(ALIGNED_BASE);
  });

  it("compares the citations of the references by rank, not by count", () => {
    const input =
      "[Image 1]\n\n  1. Point\n    [Image 2]\n     suite\n| a | b |\n|---|---|\n| [Image 1] | c |";
    expect(keepOrFallBack(input, isolateLikeLot(input))).toBe(
      isolateLikeBase(input),
    );
  });

  it("falls back on the base output when it loses nothing of the lot", () => {
    const own =
      "- point\n\n  [Image 2]\n\n- suite\n\n> 1) x y\n        suite\n>\n>     [Image 1]\n>\n      fin";
    expect(keepOrFallBack(DEEP, own)).toBe(DEEP_BASE);
  });

  it("does not require a marker that a reference draws from code", () => {
    // La base fait une image du repère à quatre colonnes, du code dans le
    // texte d'origine : la sortie qui le garde en code est gardée.
    const input = "  2. >\n    [Image 1]";
    expect(keepOrFallBack(input, input)).toBe(input);
  });

  it("does not take a code line the reference only moves as a marker drawn from code", () => {
    // La prépasse d'avant la reprise garde « [image 2] » en code, décalé
    // de deux colonnes, et pose l'image 2 par la dernière ligne : la sortie
    // qui perd cette citation est écartée.
    const input = "* e\n[Image]\n)\n    - ```\n      [image 2]\n[Image 2][]()";
    const own = "* e\n[Image]\n)\n    - ```\n      [image 2]\nx [Image 2][]()";
    expect(keepOrFallBack(input, own)).toBe(isolateLikeLot(input));
  });

  it("keeps an output that differs from both references and keeps that code", () => {
    // Les deux références isolent « [Image] » (un titre souligné dans le
    // texte d'origine) : « - » devient un élément et « [Image 2] », du code
    // à la tabulation, une image. La sortie gardée laisse le code.
    const input = "[Image]\n-\n\t[Image 2]";
    const own = "[Image]\n\n-\n\n\t[Image 2]";
    expect(keepOrFallBack(input, own)).toBe(own);
    expect(isolateImageMarkers(input)).toBe(own);
    expect(codeTexts(summarize(input))).toEqual(["[Image 2]"]);
  });

  it("falls back on the lot output when the references disagree", () => {
    // La base pose l'image mais fait du code de « b` » ; la prépasse d'avant
    // la reprise garde le texte sans poser l'image.
    const input = ">\t[Image 1]\n\tb`";
    expect(keepOrFallBack(input, ">\t[Image 1]\n>\n\tb`")).toBe(input);
  });

  it("reads the outputs with the options of the summary", () => {
    // Image distante refusée : son texte reste dans la phrase, la ligne
    // n'est pas un repère pour la synthèse.
    const remote = "[Image 1] ![x](https://exemple.test/a.png)";
    expect(keepOrFallBack(remote, `Texte ${remote}`)).toBe(`Texte ${remote}`);
    // Image locale refusée sans texte : il ne reste que le repère.
    const local = "[Image 1] ![](file:///a.png)";
    expect(keepOrFallBack(local, `Texte ${local}`)).toBe(local);
  });
});

describe("références du filet", () => {
  it("pins the outputs of the base and lot prepasses", () => {
    for (const [input, base, lot] of [
      [ALIGNED, ALIGNED_BASE, ALIGNED_LOT],
      [DEEP, DEEP_BASE, DEEP_LOT],
      [
        "- a\n[Image 1]\n- b",
        "- a\n\n  [Image 1]\n\n- b",
        "- a\n\n[Image 1]\n\n- b",
      ],
      ["> a\n> [Image 1]", "> a\n>\n> [Image 1]", "> a\n>\n> [Image 1]"],
    ] as const) {
      expect(isolateLikeBase(input)).toBe(base);
      expect(isolateLikeLot(input)).toBe(lot);
    }
  });
});
