import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

// Issue 804, repère collé à un élément de liste et blocs qui l'entourent :
// même chemin que la synthèse enregistrée (sans balises de provenance).
function summarize(text: string): JSONContent {
  return replaceImageMarkers(
    md2json(isolateImageMarkers(text), { stripRemoteImages: true }),
    ["a.png"],
  );
}

const image = { type: "image", attrs: { attachmentId: "a.png" } };

const paragraph = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const codeBlock = (text: string, language = "") => ({
  type: "codeBlock",
  attrs: { language },
  content: [{ type: "text", text }],
});

const item = (...content: JSONContent[]) => ({ type: "listItem", content });

const bulletList = (...items: JSONContent[]) => ({
  type: "bulletList",
  content: items,
});

/** Textes des blocs de code du document, dans l'ordre. */
function codeTexts(doc: JSONContent): string[] {
  const found: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "codeBlock") {
      found.push((node.content ?? []).map((child) => child.text).join(""));
    }
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return found;
}

function expectPlaced(doc: JSONContent) {
  expect(JSON.stringify(doc)).toContain('"attachmentId":"a.png"');
  expect(JSON.stringify(doc)).not.toContain("[Image");
}

// Un repère collé à un élément de liste, moins indenté que son contenu, en
// est la continuation paresseuse : il reste dans l'élément, indenté à la
// colonne de son contenu, une ligne vide avant et après. La liste n'est pas
// coupée et la suite de l'élément garde sa forme.
describe("isolateImageMarkers, repère paresseux sous un élément de liste", () => {
  it("keeps a lazy marker in its list item, with the item's code block", () => {
    const text = "1. Étape\n[Image 1]\n    ```bash\n    npm i\n    ```\n2. Fin";
    expect(isolateImageMarkers(text)).toBe(
      "1. Étape\n\n   [Image 1]\n\n    ```bash\n    npm i\n    ```\n2. Fin",
    );
    expect(summarize(text).content).toEqual([
      {
        type: "orderedList",
        attrs: { start: 1 },
        content: [
          item(paragraph("Étape"), codeBlock("npm i", "bash")),
          item(paragraph("Fin")),
        ],
      },
      image,
    ]);
  });

  it("keeps a lazy marker in its list item, with the item's sub-list", () => {
    const text = "- Point\n[Image 1]\n    - Sous-point\n- Autre";
    expect(isolateImageMarkers(text)).toBe(
      "- Point\n\n  [Image 1]\n\n    - Sous-point\n- Autre",
    );
    expect(summarize(text).content).toEqual([
      bulletList(
        item(paragraph("Point"), bulletList(item(paragraph("Sous-point")))),
        item(paragraph("Autre")),
      ),
      image,
    ]);
  });

  it("places the image and keeps the item's following lines out of code", () => {
    for (const [text, isolated] of [
      [
        "- Parent\n[Image 1]\n    - enfant",
        "- Parent\n\n  [Image 1]\n\n    - enfant",
      ],
      [
        "10. Étape\n[Image 1]\n    suite",
        "10. Étape\n\n    [Image 1]\n\n    suite",
      ],
      ["   - c\n    [Image 1]", "   - c\n\n     [Image 1]"],
      ["   - c\n\t[Image 1]", "   - c\n\n     [Image 1]"],
      ["   - c\n  \t[Image 1]", "   - c\n\n     [Image 1]"],
      ["   - c\n    [Image 1]\nSuite", "   - c\n\n     [Image 1]\n\nSuite"],
      ["- a\n  1.   b\n      [Image 1]", "- a\n  1.   b\n\n       [Image 1]"],
    ]) {
      expect(isolateImageMarkers(text)).toBe(isolated);
      const doc = summarize(text);
      expectPlaced(doc);
      expect(codeTexts(doc)).toEqual([]);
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
      const doc = summarize(text);
      expectPlaced(doc);
      expect(codeTexts(doc)).toEqual([]);
    }
    // Dans une citation, markdown-it lit cette ligne comme du code de
    // l'élément : elle reste telle quelle.
    const quoted = ">- \n>   \t[Image 1]";
    expect(isolateImageMarkers(quoted)).toBe(quoted);
  });
});

// Comme avant la reprise : la ligne vide après le repère est toujours
// écrite, l'image est placée. Une ligne de suite à quatre colonnes du
// conteneur qui reste devient alors du code indenté (limite connue).
describe("isolateImageMarkers, ligne vide après le repère", () => {
  it("isolates the marker even when the next line becomes indented code", () => {
    for (const [text, isolated, code] of [
      ["[Image 1]\n    code", "[Image 1]\n\n    code", ["code"]],
      [
        "- a\n  [Image 1]\n      code",
        "- a\n\n  [Image 1]\n\n      code",
        ["code"],
      ],
      ["> q\n[Image 1]\n    code", "> q\n\n[Image 1]\n\n    code", ["code"]],
      ["- a\n\n[Image 1]\n    code", "- a\n\n[Image 1]\n\n    code", ["code"]],
      [
        "   - c\n[Image 1]\n    ```",
        "   - c\n\n     [Image 1]\n\n    ```",
        ["```"],
      ],
    ] as const) {
      expect(isolateImageMarkers(text)).toBe(isolated);
      const doc = summarize(text);
      expectPlaced(doc);
      expect(codeTexts(doc)).toEqual(code);
    }
  });
});

// Après un bloc qui n'est pas un paragraphe (titre, bloc délimité), une
// ligne moins indentée que le contenu de l'élément le ferme ; à quatre
// colonnes ou plus du conteneur qui reste, c'est du code indenté, que la
// prépasse ne touche pas.
describe("isolateImageMarkers, code indenté après un bloc d'élément", () => {
  it("leaves a marker line that markdown-it reads as indented code", () => {
    for (const [text, code] of [
      ["  1. a\n     ```\n     x\n     ```\n    [Image 1]", ["x", "[Image 1]"]],
      ["100. # titre\n    [Image 1]", ["[Image 1]"]],
      ["- Point\n# Titre\n\t[Image 1]\n    code", ["[Image 1]\ncode"]],
      // Un élément vide suivi d'une ligne vide est fermé : le repère est du
      // code à la racine, la ligne suivante n'en est pas séparée.
      ["-\n\n\t[Image 1]\nSuite", ["[Image 1]"]],
    ] as const) {
      expect(isolateImageMarkers(text)).toBe(text);
      expect(codeTexts(summarize(text))).toEqual(code);
    }
  });

  // Une tabulation avance depuis le début de la ligne, préfixe de citation
  // compris : ici à six colonnes du contenu de l'élément, quatre au-delà.
  // La ligne continue le paragraphe ; isolée, elle deviendrait du code.
  it("counts a tab from the line start, after a quote prefix", () => {
    const text = "> - sous\n>   \t[Image 1]\n>\n>       code";
    expect(isolateImageMarkers(text)).toBe(text);
    expect(codeTexts(summarize(text))).toEqual(["code"]);
  });
});

// Après un paragraphe, un élément vide ou numéroté autrement qu'à 1 ne
// commence pas de liste (markdown-it) : la ligne continue le paragraphe et
// le repère qui suit est isolé comme après du texte.
describe("isolateImageMarkers, faux élément de liste après un paragraphe", () => {
  it("isolates a marker after a list marker that cannot interrupt a paragraph", () => {
    for (const [text, first] of [
      ["Texte\n1.\n[Image 1]", "Texte 1."],
      ["Texte\n* \n[Image 1]", "Texte *"],
      ["Texte\n2.\n[Image 1]", "Texte 2."],
    ]) {
      const doc = summarize(text);
      expect(doc.content).toEqual([paragraph(first), image]);
    }
  });
});
