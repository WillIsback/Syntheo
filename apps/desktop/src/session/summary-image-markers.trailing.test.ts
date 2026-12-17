import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

import { extractNoteMarks } from "~/session/note-marks";

// Issue 974 : un repère « [Image N] » en fin de paragraphe, après le texte,
// ne s'affiche jamais en texte. Il est traité comme un repère seul : l'image
// est posée après le bloc de premier niveau, ou le repère est retiré s'il ne
// désigne aucune image jointe.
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

const bold = (text: string) => ({
  type: "text",
  marks: [{ type: "bold" }],
  text,
});

describe("replaceImageMarkers, repère en fin de paragraphe", () => {
  it("keeps the spaces around marked words and places the image after the list", () => {
    expect(
      summarize(
        "- Le croquis distingue deux blocs : les activités⟦ **USA** ⟧et les activités⟦ **Europe** ⟧. [Image 1]",
        ["croquis.png"],
      ).content,
    ).toEqual([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "Le croquis distingue deux blocs : les activités ",
                  },
                  bold("USA"),
                  { type: "text", text: " et les activités " },
                  bold("Europe"),
                  { type: "text", text: "." },
                ],
              },
            ],
          },
        ],
      },
      image("croquis.png"),
    ]);
  });

  it("places the image after a top-level paragraph that ends with a marker", () => {
    expect(
      summarize("Schéma retenu. [Image 1]\n\nFin.", ["a.png"]).content,
    ).toEqual([paragraph("Schéma retenu."), image("a.png"), paragraph("Fin.")]);
  });

  it("removes a trailing marker that designates no attached image", () => {
    expect(summarize("Schéma retenu. [Image 3]", ["a.png"]).content).toEqual([
      paragraph("Schéma retenu."),
    ]);
  });

  it("places every trailing marker in order", () => {
    expect(
      summarize("Les deux schémas. [Image 1] [Image 2]", ["a.png", "b.png"])
        .content,
    ).toEqual([paragraph("Les deux schémas."), image("a.png"), image("b.png")]);
  });

  it("leaves a trailing marker written as code", () => {
    expect(summarize("Écrire `[Image 1]`", ["a.png"]).content).toEqual([
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Écrire " },
          { type: "text", marks: [{ type: "code" }], text: "[Image 1]" },
        ],
      },
    ]);
  });

  it("is idempotent", () => {
    const once = summarize("- Point. [Image 1]", ["a.png"]);
    expect(replaceImageMarkers(once, ["a.png"])).toEqual(once);
  });
});
