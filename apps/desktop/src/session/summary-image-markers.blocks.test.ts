import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

// Issue 804, suite : l'état « paragraphe ouvert » ne vaut que pour un
// paragraphe. Un bloc ouvert sur la ligne même d'un élément, une ligne de
// tableau, une définition de lien ou un paragraphe de citation continué par
// paresse ne prennent pas de repère par paresse. Même chemin que la synthèse
// enregistrée (sans balises de provenance).
function summarize(text: string): JSONContent[] | undefined {
  return replaceImageMarkers(
    md2json(isolateImageMarkers(text), { stripRemoteImages: true }),
    ["a.png"],
  ).content;
}

const image = { type: "image", attrs: { attachmentId: "a.png" } };

const text = (value: string) => ({ type: "text", text: value });

const paragraph = (value?: string) =>
  value === undefined
    ? { type: "paragraph" }
    : { type: "paragraph", content: [text(value)] };

const codeBlock = (value: string, language = "") => ({
  type: "codeBlock",
  attrs: { language },
  content: [text(value)],
});

const item = (...content: JSONContent[]) => ({ type: "listItem", content });

const bulletList = (...items: JSONContent[]) => ({
  type: "bulletList",
  content: items,
});

const orderedList = (start: number, ...items: JSONContent[]) => ({
  type: "orderedList",
  attrs: { start },
  content: items,
});

const blockquote = (...content: JSONContent[]) => ({
  type: "blockquote",
  content,
});

const cell = (type: string, value: string) => ({
  type,
  attrs: { colspan: 1, rowspan: 1, colwidth: null },
  content: [paragraph(value)],
});

const row = (type: string, ...values: string[]) => ({
  type: "tableRow",
  content: values.map((value) => cell(type, value)),
});

describe("isolateImageMarkers, bloc ouvert sur la ligne de l'élément", () => {
  it("follows a numbered list opened on the item line", () => {
    const input = "- 1. bfs\n  2. bft\n      [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "- 1. bfs\n  2. bft\n\n      [Image 1]",
    );
    expect(summarize(input)).toEqual([
      bulletList(
        item(
          paragraph(),
          orderedList(1, item(paragraph("bfs")), item(paragraph("bft"))),
        ),
      ),
      image,
    ]);
  });

  it("does not move the marker into a fenced block opened on the item line", () => {
    const input = "- ```\n  code\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe(input);
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph(), codeBlock("code"))),
      image,
    ]);

    const numbered = "1. ```bash\n   npm i\n[Image 1]\nSuite";
    expect(isolateImageMarkers(numbered)).toBe(
      "1. ```bash\n   npm i\n[Image 1]\n\nSuite",
    );
    expect(summarize(numbered)).toEqual([
      orderedList(1, item(paragraph(), codeBlock("npm i", "bash"))),
      image,
      paragraph("Suite"),
    ]);
  });

  it("keeps the marker and the next quote out of an item opened with a quote", () => {
    const input = "- > ***\n[Image 1]\n  > afp";
    expect(isolateImageMarkers(input)).toBe("- > ***\n\n[Image 1]\n\n  > afp");
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph(), blockquote({ type: "horizontalRule" }))),
      image,
      blockquote(paragraph("afp")),
    ]);
  });

  it("does not continue an item opened with indented code", () => {
    const input = "-     code\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("-     code\n\n[Image 1]");
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph(), codeBlock("code"))),
      image,
    ]);
  });
});

describe("isolateImageMarkers, tableau et définition de lien", () => {
  it("does not continue a table row lazily", () => {
    const input =
      "- hd\n  | bfa | bfb |\n  | - | - |\n  | bfx | bfy |\n[Image 1]\n\n    afc";
    expect(isolateImageMarkers(input)).toBe(
      "- hd\n  | bfa | bfb |\n  | - | - |\n  | bfx | bfy |\n\n[Image 1]\n\n    afc",
    );
    expect(summarize(input)).toEqual([
      bulletList(
        item(paragraph("hd"), {
          type: "table",
          content: [
            row("tableHeader", "bfa", "bfb"),
            row("tableCell", "bfx", "bfy"),
          ],
        }),
      ),
      image,
      codeBlock("afc"),
    ]);
  });

  it("does not continue a link reference definition lazily", () => {
    const input = "- [a]: https://exemple.test\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "- [a]: https://exemple.test\n\n[Image 1]",
    );
  });
});

describe("isolateImageMarkers, « > » sans espace", () => {
  it("keeps the content column when the quote marker has no space", () => {
    const input = "> 100. x\n>[Image 1]";
    expect(isolateImageMarkers(input)).toBe("> 100. x\n>\n>      [Image 1]");
    expect(summarize(input)).toEqual([
      blockquote(orderedList(100, item(paragraph("x")))),
      image,
    ]);
  });
});

describe("isolateImageMarkers, paragraphe de citation continué par paresse", () => {
  it("lets a numbered item end a lazily continued quote", () => {
    const input = "> q\nsuite\n10. Étape\n    [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "> q\nsuite\n10. Étape\n\n    [Image 1]",
    );
    expect(summarize(input)).toEqual([
      blockquote(paragraph("q suite")),
      orderedList(10, item(paragraph("Étape"))),
      image,
    ]);
  });

  it("keeps a lazily continued quote paragraph open", () => {
    const input = "> texte\nsuite\n> 10. x\n> [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "> texte\nsuite\n> 10. x\n>\n> [Image 1]",
    );
    expect(summarize(input)).toEqual([
      blockquote(paragraph("texte suite 10. x")),
      image,
    ]);
  });
});

// Une entrée par règle : retirer la règle change la sortie (vérifié par
// mutation manuelle).
describe("isolateImageMarkers, une entrée par règle", () => {
  it("keeps the quote prefix on a lazy marker", () => {
    const input = "> - Point\n> [Image 1]\n> - Autre";
    expect(isolateImageMarkers(input)).toBe(
      "> - Point\n>\n>   [Image 1]\n>\n> - Autre",
    );
    expect(summarize(input)).toEqual([
      blockquote(
        bulletList(item(paragraph("Point")), item(paragraph("Autre"))),
      ),
      image,
    ]);
  });

  it("closes the item on a thematic break", () => {
    const input = "- a\n***\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("- a\n***\n\n[Image 1]");
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph("a"))),
      { type: "horizontalRule" },
      image,
    ]);
  });

  it("reads a dash under item text as a heading underline", () => {
    const input = "- Point\n  -\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("- Point\n  -\n\n[Image 1]");
    expect(summarize(input)).toEqual([
      bulletList(
        item(paragraph(), {
          type: "heading",
          attrs: { level: 2 },
          content: [text("Point")],
        }),
      ),
      image,
    ]);
  });

  it("keeps a list item numbered other than 1 in the paragraph", () => {
    const input = "Texte\n2. suite\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("Texte\n2. suite\n\n[Image 1]");
    expect(summarize(input)).toEqual([paragraph("Texte 2. suite"), image]);
  });

  it("keeps a list marker four columns past the bullet in the paragraph", () => {
    const input = "-    b\n    - c\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "-    b\n    - c\n\n     [Image 1]",
    );
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph("b - c"))),
      image,
    ]);
  });
});

/** Textes des blocs de code du document, dans l'ordre. */
function codeTexts(content: JSONContent[] | undefined): string[] {
  const found: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "codeBlock") {
      found.push((node.content ?? []).map((child) => child.text).join(""));
    }
    for (const child of node.content ?? []) walk(child);
  };
  for (const node of content ?? []) walk(node);
  return found;
}

// Règles de lecture ajoutées pour le différentiel contre le lot : chaque
// entrée garde l'image placée et le code tel que markdown-it le lit sans
// la prépasse.
describe("isolateImageMarkers, lecture des lignes comme markdown-it", () => {
  it("reads a list-like line followed by a table delimiter as a table header", () => {
    const input = "-    a | b\n| - | - |\n  [Image 1]";
    expect(isolateImageMarkers(input)).toBe(
      "-    a | b\n| - | - |\n\n  [Image 1]",
    );
    expect(summarize(input)?.map((node) => node.type)).toEqual([
      "table",
      "image",
    ]);
  });

  it("does not reindent a marker into an item after an indented quote", () => {
    const input = "- a\n    > q\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("- a\n    > q\n\n[Image 1]");
    expect(summarize(input)).toEqual([
      bulletList(item(paragraph("a"), blockquote(paragraph("q")))),
      image,
    ]);
  });

  it("reads a list item indented with a tab", () => {
    const input = "  - a\n  \t- # t\n[Image 1]";
    expect(isolateImageMarkers(input)).toBe("  - a\n  \t- # t\n\n[Image 1]");
    expect(codeTexts(summarize(input))).toEqual([]);
  });

  it("writes a blank line under the underline of an isolated marker", () => {
    const input = "Texte\n[Image 1]\n===\nSuite";
    expect(isolateImageMarkers(input)).toBe(
      "Texte\n\n[Image 1]\n\n===\n\nSuite",
    );
    expect(summarize(input)).toEqual([
      paragraph("Texte"),
      image,
      paragraph("==="),
      paragraph("Suite"),
    ]);
  });

  // Moins citée de deux niveaux, une ligne de bloc en retrait de quatre
  // colonnes fermait la citation et devenait du code.
  it("keeps as code a line that closed a nested quote", () => {
    const input = ">> a\n>> [Image 1]\nsuite\n    ---";
    expect(isolateImageMarkers(input)).toBe(
      ">> a\n>>\n>> [Image 1]\n>>\nsuite\n\n    ---",
    );
    expect(codeTexts(summarize(input))).toEqual(["---"]);
  });

  it("falls back on the references, which leave as is a deep marker after a lazy line", () => {
    const input = "> 1) x y\n        suite\n>     [Image 1]\n      fin";
    expect(isolateImageMarkers(input)).toBe(input);
    expect(codeTexts(summarize(input))).toEqual([]);
  });
});
