import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";
import {
  attachmentIdFromImageSrc,
  summaryBodyToMarkdown,
} from "./summary-markdown";

import { extractNoteMarks } from "~/session/note-marks";

// Issue 804 : chemin réel de la synthèse enregistrée, balises de provenance
// retirées, Markdown isolé, analysé et filtré, puis repères remplacés.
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

describe("replaceImageMarkers", () => {
  it("replaces a whole-paragraph marker with the attached image", () => {
    expect(
      summarize("# Revue\n\nSchéma retenu.\n\n[Image 1]\n\nFin.", [
        "schema.png",
      ]).content,
    ).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Revue" }],
      },
      paragraph("Schéma retenu."),
      image("schema.png"),
      paragraph("Fin."),
    ]);
  });

  it("reads the marker once the provenance marks are removed", () => {
    expect(
      summarize("Avant\n\n⟦[Image 1]⟧\n\nAprès", ["a.png"]).content,
    ).toEqual([paragraph("Avant"), image("a.png"), paragraph("Après")]);
  });

  it("follows the order of the attached images, pre-meeting memo included", () => {
    expect(
      summarize("[Image 2]\n\n[Image 1]", ["memo.png", "note.png"]).content,
    ).toEqual([image("note.png"), image("memo.png")]);
  });

  it("keeps an identifier with spaces, accents and parentheses as is", () => {
    expect(summarize("[Image 1]", ["capture d'écran (1).png"]).content).toEqual(
      [image("capture d'écran (1).png")],
    );
  });

  it("takes a marker the model put on its own line without blank lines", () => {
    expect(summarize("Intro\n[Image 1]\nSuite", ["a.png"]).content).toEqual([
      paragraph("Intro"),
      image("a.png"),
      paragraph("Suite"),
    ]);
  });

  it("leaves a marker in the middle of a sentence as text", () => {
    expect(
      summarize("Voir [Image 1] pour le détail.", ["a.png"]).content,
    ).toEqual([paragraph("Voir [Image 1] pour le détail.")]);
  });

  it("removes a lone marker that designates no attached image", () => {
    expect(
      summarize("Avant\n\n[Image 3]\n\n[Image]\n\n[Image 2]\n\nAprès", [
        "a.png",
        null,
      ]).content,
    ).toEqual([paragraph("Avant"), paragraph("Après")]);
  });

  it("shows an image cited twice only at its first occurrence", () => {
    expect(
      summarize("[Image 1]\n\nTexte\n\n- point\n- [Image 1]", ["a.png"])
        .content,
    ).toEqual([
      image("a.png"),
      paragraph("Texte"),
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph("point")] }],
      },
    ]);
  });

  it("does not add an image the model did not cite", () => {
    expect(summarize("Seul texte.", ["a.png", "b.png"]).content).toEqual([
      paragraph("Seul texte."),
    ]);
  });

  it("never touches a marker inside code", () => {
    const doc = summarize("```\n[Image 1]\n```\n\n`[Image 1]`", ["a.png"]);
    expect(doc.content).toEqual([
      {
        type: "codeBlock",
        attrs: { language: "" },
        content: [{ type: "text", text: "[Image 1]" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", marks: [{ type: "code" }], text: "[Image 1]" },
        ],
      },
    ]);
  });

  it("moves a marker out of a list item, right after the list, and drops the emptied item", () => {
    expect(
      summarize("- a\n- [Image 1]\n- b\n\nFin", ["a.png"]).content,
    ).toEqual([
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [paragraph("a")] },
          { type: "listItem", content: [paragraph("b")] },
        ],
      },
      image("a.png"),
      paragraph("Fin"),
    ]);
  });

  it("keeps the first paragraph of a list item whose marker followed it", () => {
    expect(summarize("- a\n  [Image 1]", ["a.png"]).content).toEqual([
      {
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph("a")] }],
      },
      image("a.png"),
    ]);
  });

  it("handles a task list item, a quote and a table cell", () => {
    expect(
      summarize(
        "- [ ] tâche\n- [Image 1]\n\n> [Image 2]\n\n| a | b |\n|---|---|\n| [Image 3] | x |",
        ["a.png", "b.png", "c.png"],
      ).content,
    ).toEqual([
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: false },
            content: [paragraph("tâche")],
          },
        ],
      },
      image("a.png"),
      image("b.png"),
      {
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              {
                type: "tableHeader",
                attrs: { colspan: 1, rowspan: 1, colwidth: null },
                content: [paragraph("a")],
              },
              {
                type: "tableHeader",
                attrs: { colspan: 1, rowspan: 1, colwidth: null },
                content: [paragraph("b")],
              },
            ],
          },
          {
            type: "tableRow",
            content: [
              {
                type: "tableCell",
                attrs: { colspan: 1, rowspan: 1, colwidth: null },
                content: [{ type: "paragraph" }],
              },
              {
                type: "tableCell",
                attrs: { colspan: 1, rowspan: 1, colwidth: null },
                content: [paragraph("x")],
              },
            ],
          },
        ],
      },
      image("c.png"),
    ]);
  });

  it("keeps a list item valid when its leading marker is removed before a nested list", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                paragraph("[Image 1]"),
                {
                  type: "bulletList",
                  content: [
                    { type: "listItem", content: [paragraph("sous-point")] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    expect(replaceImageMarkers(doc, ["a.png"]).content).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              { type: "paragraph" },
              {
                type: "bulletList",
                content: [
                  { type: "listItem", content: [paragraph("sous-point")] },
                ],
              },
            ],
          },
        ],
      },
      image("a.png"),
    ]);
  });

  it("lifts a marker line out of a multi-line quote, right after the quote", () => {
    expect(
      summarize("> Citation\n> [Image 1]\n> fin\n\nAprès", ["a.png"]).content,
    ).toEqual([
      {
        type: "blockquote",
        content: [paragraph("Citation"), paragraph("fin")],
      },
      image("a.png"),
      paragraph("Après"),
    ]);
  });

  it("lifts a marker line continuing a nested list item, right after the top-level list", () => {
    expect(
      summarize("- a\n  - b\n    [Image 1]\n- c\n\nFin", ["a.png"]).content,
    ).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              paragraph("a"),
              {
                type: "bulletList",
                content: [{ type: "listItem", content: [paragraph("b")] }],
              },
            ],
          },
          { type: "listItem", content: [paragraph("c")] },
        ],
      },
      image("a.png"),
      paragraph("Fin"),
    ]);
  });

  it("drops a nested list item left empty by its marker", () => {
    expect(summarize("- a\n  - [Image 1]\n- c", ["a.png"]).content).toEqual([
      {
        type: "bulletList",
        content: [
          { type: "listItem", content: [paragraph("a")] },
          { type: "listItem", content: [paragraph("c")] },
        ],
      },
      image("a.png"),
    ]);
  });

  it("lifts a marker line of a list inside a quote", () => {
    expect(summarize("> - a\n>   [Image 1]\n> - b", ["a.png"]).content).toEqual(
      [
        {
          type: "blockquote",
          content: [
            {
              type: "bulletList",
              content: [
                { type: "listItem", content: [paragraph("a")] },
                { type: "listItem", content: [paragraph("b")] },
              ],
            },
          ],
        },
        image("a.png"),
      ],
    );
  });

  it("removes a lone marker whatever its number", () => {
    expect(
      summarize("Avant\n[Image 12345]\nAprès\n\n> x\n> [Image 99999]", [
        "a.png",
      ]).content,
    ).toEqual([
      paragraph("Avant"),
      paragraph("Après"),
      { type: "blockquote", content: [paragraph("x")] },
    ]);
  });

  // Un filet n'ouvre pas d'élément de liste : la ligne indentée qui le suit
  // reste du code, sans ligne vide ajoutée.
  it("never takes a thematic break for a list item", () => {
    for (const input of [
      "- - -\n\n    [Image 1]\n    code",
      "* * *\n    [Image 1]",
      "- a\n\n___\n    [Image 1]",
    ]) {
      expect(isolateImageMarkers(input)).toBe(input);
    }
  });

  it("never touches an indented code block or a fence inside a quote", () => {
    expect(
      summarize(
        "Texte\n\n    [Image 1]\n\n> ```\n> [Image 1]\n> ```\n\n- a\n\n      [Image 1]",
        ["a.png"],
      ).content,
    ).toEqual([
      paragraph("Texte"),
      {
        type: "codeBlock",
        attrs: { language: "" },
        content: [{ type: "text", text: "[Image 1]" }],
      },
      {
        type: "blockquote",
        content: [
          {
            type: "codeBlock",
            attrs: { language: "" },
            content: [{ type: "text", text: "[Image 1]" }],
          },
        ],
      },
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              paragraph("a"),
              {
                type: "codeBlock",
                attrs: { language: "" },
                content: [{ type: "text", text: "[Image 1]" }],
              },
            ],
          },
        ],
      },
    ]);
  });

  it("does not turn an indented continuation line at the top level into code", () => {
    const text = "Intro\n    [Image 1]\nSuite";
    expect(isolateImageMarkers(text)).toBe(text);
  });

  it("leaves a valid empty document when only an unusable marker remains", () => {
    expect(summarize("[Image 4]", ["a.png"])).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
  });

  it("is idempotent", () => {
    const once = summarize(
      "Intro\n\n[Image 1]\n\n- a\n- [Image 2]\n\n[Image 9]",
      ["a.png", "b.png"],
    );
    expect(replaceImageMarkers(once, ["a.png", "b.png"])).toEqual(once);
    expect(isolateImageMarkers(isolateImageMarkers("a\n[Image 1]\nb"))).toBe(
      isolateImageMarkers("a\n[Image 1]\nb"),
    );
    for (const text of [
      "> Citation\n> [Image 1]\n> fin",
      "- a\n  - b\n    [Image 1]\n- c",
    ]) {
      expect(isolateImageMarkers(isolateImageMarkers(text))).toBe(
        isolateImageMarkers(text),
      );
    }
  });

  it("returns the same document when there is no marker", () => {
    const doc = md2json("# Titre\n\n- a\n- b", { stripRemoteImages: true });
    expect(replaceImageMarkers(doc, ["a.png"])).toBe(doc);
  });

  // Le filtre des images générées n'est pas assoupli : une image écrite par
  // le modèle reste retirée, seul le repère désigne une pièce jointe.
  it("still drops an image the model wrote itself", () => {
    expect(
      summarize(
        "![x](attachment://a.png)\n\n![y](https://exemple.fr/y.png)\n\n![z](asset://localhost/a.png)",
        ["a.png"],
      ).content,
    ).toEqual([paragraph("x"), paragraph("y"), paragraph("z")]);
  });

  // Versions précédentes, relecture, chat : le corps enregistré relu en
  // Markdown garde l'image hors de la liste, désignée par sa pièce jointe.
  it("round-trips through summaryBodyToMarkdown", () => {
    const body = summarize(
      "# Revue\n\n- a\n- [Image 1]\n- b\n\n> cité\n> \n> [Image 2]",
      ["capture (1).png", "schéma.png"],
    );
    const markdown = summaryBodyToMarkdown(JSON.stringify(body), "json");

    expect(markdown).toContain("- a\n\n- b");
    expect(markdown).not.toContain("[Image");
    const reparsed = md2json(markdown).content ?? [];
    expect(reparsed.map((node) => node.type)).toEqual([
      "heading",
      "bulletList",
      "image",
      "blockquote",
      "image",
    ]);
    expect(
      reparsed
        .filter((node) => node.type === "image")
        .map((node) => attachmentIdFromImageSrc(node.attrs?.src)),
    ).toEqual(["capture (1).png", "schéma.png"]);
  });
});

describe("isolateImageMarkers", () => {
  it("puts blank lines around a marker line, outside code fences only", () => {
    expect(
      isolateImageMarkers(
        "a\n[Image 1]\nb\n```\n[Image 2]\n```\n~~~\n[Image 3]\n~~~",
      ),
    ).toBe("a\n\n[Image 1]\n\nb\n```\n[Image 2]\n```\n~~~\n[Image 3]\n~~~");
  });

  it("writes the blank separator lines with the quote prefix", () => {
    expect(isolateImageMarkers("> Citation\n> [Image 1]\n> fin")).toBe(
      "> Citation\n>\n> [Image 1]\n>\n> fin",
    );
    expect(isolateImageMarkers("- a\n  - b\n    [Image 1]\n- c")).toBe(
      "- a\n  - b\n\n    [Image 1]\n\n- c",
    );
  });

  it("leaves text without a marker line unchanged", () => {
    const text = "# T\n\n- a [Image 1]\n- b\n";
    expect(isolateImageMarkers(text)).toBe(text);
  });
});

// QA 0.10.0-19 (D4) : un modèle qui ne lit pas les images voit chaque image
// sous « [Image] », sans numéro. Quand la requête n'en désigne qu'une et que
// la réponse n'a qu'un « [Image] », ce repère est cette image ; sinon, la
// règle reste : le repère sans numéro est retiré.
describe("repère sans numéro d'une seule image", () => {
  const unnumbered = (text: string, sole?: string) =>
    replaceImageMarkers(
      md2json(isolateImageMarkers(text), { stripRemoteImages: true }),
      [],
      sole,
    ).content;

  it("pose l'image au repère quand elle est la seule désignée", () => {
    expect(unnumbered("Avant.\n\n[Image]\n\nAprès.", "dessin-1.png")).toEqual([
      paragraph("Avant."),
      image("dessin-1.png"),
      paragraph("Après."),
    ]);
  });

  it("retire deux repères sans numéro, comme avant", () => {
    expect(
      unnumbered("Avant.\n\n[Image]\n\nMilieu.\n\n[Image]", "dessin-1.png"),
    ).toEqual([paragraph("Avant."), paragraph("Milieu.")]);
  });

  it("retire le repère sans image unique à désigner, comme avant", () => {
    expect(unnumbered("Avant.\n\n[Image]\n\nAprès.")).toEqual([
      paragraph("Avant."),
      paragraph("Après."),
    ]);
  });

  it("ne touche pas aux repères numérotés", () => {
    expect(
      replaceImageMarkers(
        md2json(isolateImageMarkers("[Image 1]\n\n[Image]"), {
          stripRemoteImages: true,
        }),
        ["photo.png"],
        "dessin-1.png",
      ).content,
    ).toEqual([image("photo.png"), image("dessin-1.png")]);
  });
});

// QA 0.10.0-20 (D-C) : la consigne annonce « [Image N] » ; un vrai modèle
// sans vision recopie donc un numéro. Sans image jointe, un repère seul,
// numéroté ou non, désigne le croquis unique ; sinon la règle reste.
describe("repère numéroté sans image jointe", () => {
  const answer = (text: string, sent: ReadonlyArray<string>, sole?: string) =>
    replaceImageMarkers(
      md2json(isolateImageMarkers(text), { stripRemoteImages: true }),
      sent,
      sole,
    ).content;

  it("« [Image 1] » sans image jointe pose le croquis", () => {
    expect(answer("Avant.\n\n[Image 1]\n\nAprès.", [], "dessin-1.png")).toEqual(
      [paragraph("Avant."), image("dessin-1.png"), paragraph("Après.")],
    );
  });

  it("« [Image 2] », hors bornes, pose aussi le croquis", () => {
    expect(answer("[Image 2]\n\nAprès.", [], "dessin-1.png")).toEqual([
      image("dessin-1.png"),
      paragraph("Après."),
    ]);
  });

  it("deux repères : la règle reste", () => {
    expect(
      answer("[Image 1]\n\nMilieu.\n\n[Image 2]", [], "dessin-1.png"),
    ).toEqual([paragraph("Milieu.")]);
  });

  it("avec une image jointe : la règle reste", () => {
    expect(
      answer("[Image 2]\n\nAprès.", ["photo.png"], "dessin-1.png"),
    ).toEqual([paragraph("Après.")]);
  });
  // Fusion de main (issue 974) : un repère en fin de paragraphe compte
  // comme un repère seul pour la règle du croquis unique.
  it("« [Image] » en fin de phrase pose le croquis", () => {
    expect(
      answer(
        "Le schéma résume la décision. [Image]\n\nAprès.",
        [],
        "dessin-1.png",
      ),
    ).toEqual([
      paragraph("Le schéma résume la décision."),
      image("dessin-1.png"),
      paragraph("Après."),
    ]);
  });

  it("« [Image 1] » en fin de phrase, sans image jointe, pose le croquis", () => {
    expect(answer("Voir le schéma. [Image 1]", [], "dessin-1.png")).toEqual([
      paragraph("Voir le schéma."),
      image("dessin-1.png"),
    ]);
  });

  it("un repère en fin de phrase et un repère seul : la règle reste", () => {
    expect(
      answer("Voir le schéma. [Image]\n\n[Image]", [], "dessin-1.png"),
    ).toEqual([paragraph("Voir le schéma.")]);
  });
});
