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
