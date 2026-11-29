import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

import { extractNoteMarks } from "~/session/note-marks";

// Issue 804, cas limites : même chemin que la synthèse enregistrée.
function summarize(
  text: string,
  attachmentIds: ReadonlyArray<string | null | undefined>,
): JSONContent {
  return replaceImageMarkers(
    md2json(isolateImageMarkers(extractNoteMarks(text).text), {
      stripRemoteImages: true,
    }),
    attachmentIds,
  );
}

const image = (attachmentId: string) => ({
  type: "image",
  attrs: { attachmentId },
});

const paragraph = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const codeBlock = (text: string) => ({
  type: "codeBlock",
  attrs: { language: "" },
  content: [{ type: "text", text }],
});

/** Durée d'un appel, en millisecondes. */
function elapsed(run: () => unknown): number {
  const start = performance.now();
  run();
  return performance.now() - start;
}

describe("isolateImageMarkers, pires cas", () => {
  // Les espaces entre deux « > » pouvaient être lues de deux façons, et une
  // fin de ligne que « . » ne lit pas faisait tout réessayer : 2^n essais.
  // À 24 niveaux, l'ancien motif prend déjà plus de 100 ms par texte sur un
  // poste rapide (2^24 essais) : son retour fait échouer ce test au lieu de
  // figer le job, comme à 40 niveaux.
  it("reads 24 nested quote markers in linear time", () => {
    const quotes = Array.from({ length: 24 }, () => ">").join(" ");
    for (const end of ["\r", "\u2028", "\u2029"]) {
      const markdown = `[Image 1]\n${quotes}${end}\n${quotes} x${end}`;
      expect(elapsed(() => isolateImageMarkers(markdown))).toBeLessThan(100);
    }
  });

  // Seuil mesuré sur la prépasse seule : la durée de `md2json` n'en dépend
  // pas et ne doit pas masquer un retour en arrière de la prépasse.
  it("reads long fence, list, thematic break and marker lines far below a second", () => {
    const n = 20_000;
    const lines = [
      `   ${"`".repeat(n)}\u2028`,
      `${"~".repeat(n)}\u2029`,
      `${" ".repeat(3)}${"- ".repeat(n)}\u2028`,
      `${"* ".repeat(n)}x`,
      `${" ".repeat(n)}-${" ".repeat(n)}\u2028`,
      `[image${" ".repeat(n)}x`,
      `\\[ image ${" ".repeat(n)}1${" ".repeat(n)}\\]${" ".repeat(n)}x`,
      `${"[ ".repeat(n)}image`,
    ];
    for (const line of lines) {
      const markdown = `[Image 1]\n${line}\nSuite`;
      expect(elapsed(() => isolateImageMarkers(markdown))).toBeLessThan(1000);
    }
  });
});

describe("replaceImageMarkers, pires cas", () => {
  // Mesure sur le remplacement seul, document construit à la main : ni la
  // prépasse ni `md2json` n'entrent dans la durée.
  it("reads long marker-like paragraphs and deep containers far below a second", () => {
    const n = 20_000;
    const texts = [
      `[image${" ".repeat(n)}x`,
      `[ image ${" ".repeat(n)}1${" ".repeat(n)}x`,
      `${"[ ".repeat(n)}image`,
      `[Image ${"1".repeat(n)}x`,
    ];
    let nested: JSONContent = paragraph("[Image 1]");
    for (let level = 0; level < 1000; level++) {
      nested = {
        type: "blockquote",
        content: [nested, paragraph("[Image 2]")],
      };
    }
    const doc: JSONContent = {
      type: "doc",
      content: [...texts.map(paragraph), nested],
    };
    let result: JSONContent | undefined;
    expect(
      elapsed(() => {
        result = replaceImageMarkers(doc, ["a.png", "b.png"]);
      }),
    ).toBeLessThan(1000);
    expect(result?.content?.slice(-2)).toEqual([
      image("a.png"),
      image("b.png"),
    ]);
  });
});

describe("isolateImageMarkers, fins de ligne", () => {
  it("isolates a marker line in a summary written with CRLF or CR line ends", () => {
    for (const end of ["\r\n", "\r"]) {
      expect(
        summarize(`Intro${end}[Image 1]${end}Suite`, ["a.png"]).content,
      ).toEqual([paragraph("Intro"), image("a.png"), paragraph("Suite")]);
    }
  });

  it("isolates a quoted marker line with CRLF line ends", () => {
    expect(isolateImageMarkers("> Citation\r\n> [Image 1]\r\n> fin")).toBe(
      "> Citation\n>\n> [Image 1]\n>\n> fin",
    );
  });
});

describe("isolateImageMarkers, blocs délimités", () => {
  // markdown-it : la clôture d'un bloc délimité a au plus trois espaces de
  // retrait, comptés depuis la colonne du conteneur.
  it("does not close a fence on a fence line indented by four spaces or more", () => {
    for (const text of [
      "```\n    ```\n[Image 1]\n```",
      "~~~\n     ~~~\n[Image 1]\n~~~",
      "- a\n\n  ```\n  code\n      ```\n  [Image 1]\n  ```",
      "> ```\n>     ```\n> [Image 1]\n> ```",
    ]) {
      expect(isolateImageMarkers(text)).toBe(text);
    }
    expect(
      summarize("```\n    ```\n[Image 1]\n```\n\nSuite", ["a.png"]).content,
    ).toEqual([codeBlock("    ```\n[Image 1]"), paragraph("Suite")]);
  });

  it("still closes a fence indented by up to three spaces from its container", () => {
    expect(
      summarize("```\ncode\n   ```\n[Image 1]", ["a.png"]).content,
    ).toEqual([codeBlock("code"), image("a.png")]);
    expect(
      summarize("- a\n\n  ```\n  code\n     ```\n  [Image 1]", ["a.png"])
        .content,
    ).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [paragraph("a"), codeBlock("code")],
          },
        ],
      },
      image("a.png"),
    ]);
  });
});

describe("isolateImageMarkers, revue de la prépasse", () => {
  const list = (...content: JSONContent[]) => ({
    type: "bulletList",
    content: [{ type: "listItem", content }],
  });

  // Un bloc ouvert à la racine ne se ferme qu'à la racine : « > ``` » y est
  // une ligne de code, pas une clôture.
  it("does not close a root fence on a quoted fence line", () => {
    const text = "```\n> ```\n[Image 1]\n```";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(summarize(`${text}\n\nSuite`, ["a.png"]).content).toEqual([
      codeBlock("> ```\n[Image 1]"),
      paragraph("Suite"),
    ]);
  });

  // Moins indentée que le contenu de l'élément, la ligne ferme l'élément et
  // son bloc ; à la racine, elle ouvre un nouveau bloc délimité.
  it("does not take a fence line less indented than its container for a closing fence", () => {
    const text = "- a\n\n  ```\n  code\n```\n[Image 1]\n```";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(summarize(`${text}\n\nSuite`, ["a.png"]).content).toEqual([
      list(paragraph("a"), codeBlock("code")),
      codeBlock("[Image 1]"),
      paragraph("Suite"),
    ]);
  });

  // Dans un bloc ouvert dans un élément de liste, « > » indenté comme le
  // contenu est du code : le retrait se mesure avant le préfixe de citation.
  it("keeps a quoted line inside a fence in a list item as code", () => {
    const text = "- a\n  ```\n  > quoted\n  [Image 1]\n  ```\nSuite";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(summarize(text, ["a.png"]).content).toEqual([
      list(paragraph("a"), codeBlock("> quoted\n[Image 1]")),
      paragraph("Suite"),
    ]);
  });

  // Une tabulation avance à la colonne multiple de quatre suivante.
  it("isolates a marker line indented by a tab in a list item", () => {
    expect(summarize("- a\n\t[Image 1]", ["a.png"]).content).toEqual([
      list(paragraph("a")),
      image("a.png"),
    ]);
    // À la racine, après une ligne vide, c'est un bloc de code indenté.
    const code = "Intro\n\n\t[Image 1]";
    expect(isolateImageMarkers(code)).toBe(code);
  });
});

// Une ligne de clôture ouvrante moins indentée que le contenu de l'élément
// ouvert n'en est jamais la continuation paresseuse : elle ferme l'élément,
// et la colonne du bloc est celle du conteneur qui reste (issue 804).
describe("isolateImageMarkers, bloc délimité collé sous un élément de liste", () => {
  const orderedList = (start: number, ...items: JSONContent[][]) => ({
    type: "orderedList",
    attrs: { start },
    content: items.map((content) => ({ type: "listItem", content })),
  });
  const bulletList = (...items: JSONContent[][]) => ({
    type: "bulletList",
    content: items.map((content) => ({ type: "listItem", content })),
  });
  const bash = (text: string) => ({
    ...codeBlock(text),
    attrs: { language: "bash" },
  });

  it("isolates a marker after a fence that closes a list item at the margin", () => {
    const text =
      "1. Lancer :\n```bash\nnpm i\n```\n2. Ensuite\n\nTexte\n[Image 1]\nSuite";
    expect(isolateImageMarkers(text)).toBe(
      "1. Lancer :\n```bash\nnpm i\n```\n2. Ensuite\n\nTexte\n\n[Image 1]\n\nSuite",
    );
    expect(summarize(text, ["a.png"]).content).toEqual([
      orderedList(1, [paragraph("Lancer :")]),
      bash("npm i"),
      orderedList(2, [paragraph("Ensuite")]),
      paragraph("Texte"),
      image("a.png"),
      paragraph("Suite"),
    ]);
  });

  it("leaves a marker line inside a fence that closes a list item untouched", () => {
    const text = "- a\n```\n[Image 1]\n```";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(summarize(text, ["a.png"]).content).toEqual([
      bulletList([paragraph("a")]),
      codeBlock("[Image 1]"),
    ]);
  });

  it("isolates a marker after a fence indented less than the list item content", () => {
    const text =
      "1. Lancer :\n  ```bash\n  npm i\n  ```\n\nTexte\n[Image 1]\nSuite";
    expect(isolateImageMarkers(text)).toBe(
      "1. Lancer :\n  ```bash\n  npm i\n  ```\n\nTexte\n\n[Image 1]\n\nSuite",
    );
    expect(summarize(text, ["a.png"]).content).toEqual([
      orderedList(1, [paragraph("Lancer :")]),
      bash("npm i"),
      paragraph("Texte"),
      image("a.png"),
      paragraph("Suite"),
    ]);
  });

  it("measures the fence from the parent item when it closes a nested item", () => {
    const text =
      "1. Étape :\n   - sous-point\n   ```bash\n   cmd\n   ```\n   Texte\n   [Image 1]\n   Fin";
    expect(isolateImageMarkers(text)).toBe(
      "1. Étape :\n   - sous-point\n   ```bash\n   cmd\n   ```\n   Texte\n\n   [Image 1]\n\n   Fin",
    );
    expect(summarize(text, ["a.png"]).content).toEqual([
      orderedList(1, [
        paragraph("Étape :"),
        bulletList([paragraph("sous-point")]),
        bash("cmd"),
        paragraph("Texte"),
        paragraph("Fin"),
      ]),
      image("a.png"),
    ]);
  });

  it("measures a quoted fence from the quote when it closes a quoted list item", () => {
    const text = "> - a\n> ```\n> code\n> ```\n> t\n> [Image 1]\n> s";
    expect(isolateImageMarkers(text)).toBe(
      "> - a\n> ```\n> code\n> ```\n> t\n>\n> [Image 1]\n>\n> s",
    );
    expect(summarize(text, ["a.png"]).content).toEqual([
      {
        type: "blockquote",
        content: [
          bulletList([paragraph("a")]),
          codeBlock("code"),
          paragraph("t"),
          paragraph("s"),
        ],
      },
      image("a.png"),
    ]);
  });

  // Une tabulation mène à la colonne 4, dans le contenu de l'élément : le
  // bloc s'ouvre dans l'élément et le repère y reste du code.
  it("leaves a marker line inside a tab-indented fence in a list item untouched", () => {
    const text = "- a\n\t```\n\t[Image 1]\n\t```";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(summarize(text, ["a.png"]).content).toEqual([
      bulletList([paragraph("a"), codeBlock("[Image 1]")]),
    ]);
  });
});

// Revue de la reprise (issue 804) : une ligne moins indentée que le contenu
// de l'élément ferme son bloc délimité, qui ne se continue jamais par
// paresse. Une ligne vide insérée avant le repère entrerait dans le code
// (markdown-it y garde les lignes vides) : le repère commence déjà un bloc.
describe("isolateImageMarkers, repère qui ferme un bloc délimité d'un élément", () => {
  const codeText = (doc: JSONContent): string[] => {
    const found: string[] = [];
    const walk = (node: JSONContent) => {
      if (node.type === "codeBlock") {
        found.push((node.content ?? []).map((child) => child.text).join(""));
      }
      for (const child of node.content ?? []) walk(child);
    };
    walk(doc);
    return found;
  };

  it("adds no blank line inside the fence before the marker", () => {
    for (const [text, isolated, code] of [
      [
        "1. Lancer :\n   ```bash\n   npm i\n[Image 1]",
        "1. Lancer :\n   ```bash\n   npm i\n[Image 1]",
        "npm i",
      ],
      ["- \n  ~~~\n  - d\n[Image 1]", "- \n  ~~~\n  - d\n[Image 1]", "- d"],
      [
        "- a\n  ```\n  code\n[Image 1]\nSuite",
        "- a\n  ```\n  code\n[Image 1]\n\nSuite",
        "code",
      ],
      [
        "> - a\n>   ```\n>   code\n> [Image 1]\n> Suite",
        "> - a\n>   ```\n>   code\n> [Image 1]\n>\n> Suite",
        "code",
      ],
    ]) {
      expect(isolateImageMarkers(text)).toBe(isolated);
      const doc = summarize(text, ["a.png"]);
      expect(codeText(doc)).toEqual([code]);
      expect(JSON.stringify(doc)).toContain('"attachmentId":"a.png"');
      expect(JSON.stringify(doc)).not.toContain("[Image 1]");
    }
  });
});

// Un repère collé à un élément de liste en est la continuation paresseuse.
// Une ligne vide ferme l'élément : à quatre colonnes ou plus du conteneur
// qui reste, le repère deviendrait un bloc de code indenté (issue 804).
describe("isolateImageMarkers, repère paresseux sous un élément de liste", () => {
  it("brings a lazy marker back to the remaining container before isolating it", () => {
    for (const [text, isolated] of [
      ["   - c\n\t[Image 1]", "   - c\n\n[Image 1]"],
      ["   - c\n    [Image 1]", "   - c\n\n[Image 1]"],
      ["   - c\n  \t[Image 1]", "   - c\n\n[Image 1]"],
      ["   - c\n    [Image 1]\nSuite", "   - c\n\n[Image 1]\n\nSuite"],
      ["- a\n  1.   b\n      [Image 1]", "- a\n  1.   b\n\n  [Image 1]"],
    ]) {
      expect(isolateImageMarkers(text)).toBe(isolated);
      const doc = summarize(text, ["a.png"]);
      expect(JSON.stringify(doc)).not.toContain("codeBlock");
      expect(JSON.stringify(doc)).not.toContain("[Image 1]");
      expect(JSON.stringify(doc)).toContain('"attachmentId":"a.png"');
    }
  });

  // Un élément vide ne se poursuit pas après une ligne vide : la première
  // ligne de son contenu commence déjà un paragraphe, rien ne s'y ajoute.
  it("adds no blank line between an empty list item and its first line", () => {
    for (const text of [
      "- \n\t[Image 1]",
      "- \n    [Image 1]",
      "1.\n   [Image 1]",
    ]) {
      expect(isolateImageMarkers(text)).toBe(text);
      const doc = summarize(text, ["a.png"]);
      expect(JSON.stringify(doc)).not.toContain("codeBlock");
      expect(JSON.stringify(doc)).not.toContain("[Image 1]");
      expect(JSON.stringify(doc)).toContain('"attachmentId":"a.png"');
    }
    // Dans une citation, markdown-it lit cette ligne comme du code de
    // l'élément : elle reste telle quelle.
    const quoted = ">- \n>   \t[Image 1]";
    expect(isolateImageMarkers(quoted)).toBe(quoted);
  });

  // Après une ligne vide, une ligne de suite à quatre colonnes deviendrait
  // du code : le repère reste collé au paragraphe plutôt que de changer
  // du texte en code.
  it("adds no blank line before a continuation line that would become code", () => {
    for (const [text, isolated] of [
      ["[Image 1]\n    code", "[Image 1]\n    code"],
      ["- a\n  [Image 1]\n      code", "- a\n\n  [Image 1]\n      code"],
    ]) {
      expect(isolateImageMarkers(text)).toBe(isolated);
      expect(JSON.stringify(summarize(text, ["a.png"]))).not.toContain(
        "codeBlock",
      );
    }
  });
});

describe("replaceImageMarkers, formes du repère", () => {
  it("reads an escaped, lower-case or spaced marker", () => {
    for (const marker of ["\\[Image 1\\]", "[image 1]", "[ Image 1 ]"]) {
      expect(summarize(`Intro\n${marker}\nSuite`, ["a.png"]).content).toEqual([
        paragraph("Intro"),
        image("a.png"),
        paragraph("Suite"),
      ]);
    }
  });

  it("removes a lone marker of rank 0", () => {
    expect(summarize("Avant\n\n[Image 0]\n\nAprès", ["a.png"]).content).toEqual(
      [paragraph("Avant"), paragraph("Après")],
    );
  });

  it("replaces a bold marker alone in its paragraph", () => {
    expect(
      summarize("Avant\n\n**[Image 1]**\n\nAprès", ["a.png"]).content,
    ).toEqual([paragraph("Avant"), image("a.png"), paragraph("Après")]);
  });

  // Un titre n'est pas un paragraphe : le repère y reste du texte, l'image
  // n'est pas posée à la place d'un titre.
  it("leaves a marker alone in a heading as text", () => {
    expect(summarize("# [Image 1]\n\nSuite", ["a.png"]).content).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "[Image 1]" }],
      },
      paragraph("Suite"),
    ]);
  });
});
