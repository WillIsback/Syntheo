import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";
import { schema as noteSchema } from "@syntheo/editor/note";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";
import {
  attachmentIdFromImageSrc,
  summaryBodyToMarkdown,
} from "./summary-markdown";
import { appendTrailingImages } from "./summary-trailing-images";

import { extractNoteMarks } from "~/session/note-marks";

// Issue 804 : chemin réel de la synthèse enregistrée (balises retirées,
// Markdown isolé, analysé et filtré, repères remplacés), puis ajout en fin
// des images de la note que le modèle n'a pas replacées.
function summarize(
  text: string,
  sentIds: ReadonlyArray<string | null | undefined>,
  noteIds: ReadonlyArray<string | null | undefined> = sentIds,
  tagNames: ReadonlyArray<string> = [],
): JSONContent {
  return appendTrailingImages(
    replaceImageMarkers(
      md2json(isolateImageMarkers(extractNoteMarks(text).text), {
        stripRemoteImages: true,
      }),
      sentIds,
    ),
    noteIds,
    tagNames,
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

describe("appendTrailingImages", () => {
  it("adds at the end an attached image whose marker the model left out", () => {
    expect(summarize("# Revue\n\nPoint validé.", ["capture.png"])).toEqual({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: "Revue" }],
        },
        paragraph("Point validé."),
        image("capture.png"),
      ],
    });
  });

  it("keeps a marker written inside a sentence as text and adds the image at the end", () => {
    expect(
      summarize("Voir [Image 1] pour le détail.", ["capture.png"]).content,
    ).toEqual([
      paragraph("Voir [Image 1] pour le détail."),
      image("capture.png"),
    ]);
  });

  it("adds only the image whose marker was not placed", () => {
    expect(
      summarize("Intro\n\n[Image 2]\n\nSuite", ["a.png", "b.png"]).content,
    ).toEqual([
      paragraph("Intro"),
      image("b.png"),
      paragraph("Suite"),
      image("a.png"),
    ]);
  });

  it("adds an image whose marker sits in code", () => {
    expect(summarize("```\n[Image 1]\n```", ["a.png"]).content).toEqual([
      {
        type: "codeBlock",
        attrs: { language: "" },
        content: [{ type: "text", text: "[Image 1]" }],
      },
      image("a.png"),
    ]);
  });

  // Synthèse réduite au titre posé par la composition : elle n'est pas vide,
  // les images de la note y sont ajoutées.
  it("adds the images to a summary reduced to its title", () => {
    expect(summarize("# Revue\n\n[Image 3]", ["a.png"]).content).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Revue" }],
      },
      image("a.png"),
    ]);
  });

  it("never adds an image sent without an attachment (data:)", () => {
    expect(summarize("Intro", [null, "b.png", undefined, ""]).content).toEqual([
      paragraph("Intro"),
      image("b.png"),
    ]);
  });

  it("follows the given order, once per attachment", () => {
    expect(
      summarize("Intro", ["b.png", "a.png"], ["b.png", "a.png", "b.png"])
        .content,
    ).toEqual([paragraph("Intro"), image("b.png"), image("a.png")]);
  });

  // Ligne d'étiquettes finale posée par `compose_generated_summary` : l'image
  // ajoutée passe avant elle, la ligne reste la dernière.
  it("adds the image before the final tag line", () => {
    expect(
      summarize(
        "# Revue\n\nPoint validé.\n\n#suivi #budget",
        ["capture.png"],
        ["capture.png"],
        ["suivi", "budget"],
      ).content,
    ).toEqual([
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "Revue" }],
      },
      paragraph("Point validé."),
      image("capture.png"),
      paragraph("#suivi #budget"),
    ]);
  });

  it("keeps the image last without a tag line", () => {
    expect(
      summarize("Point validé.", ["a.png"], ["a.png"], []).content,
    ).toEqual([paragraph("Point validé."), image("a.png")]);
  });

  // Un dernier paragraphe de hashtags qui n'est pas la ligne posée par le
  // code (autres noms, autre ordre) n'est pas pris pour elle.
  it("keeps the image last when the final paragraph is not the tag line", () => {
    expect(
      summarize("Intro\n\n#piste #idée", ["a.png"], ["a.png"], ["suivi"])
        .content,
    ).toEqual([paragraph("Intro"), paragraph("#piste #idée"), image("a.png")]);
    expect(
      summarize(
        "Intro\n\n#budget #suivi",
        ["a.png"],
        ["a.png"],
        ["suivi", "budget"],
      ).content,
    ).toEqual([
      paragraph("Intro"),
      paragraph("#budget #suivi"),
      image("a.png"),
    ]);
  });

  it("never adds an image already in the summary, nested included", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [paragraph("cité"), image("a.png")],
        },
      ],
    };

    expect(appendTrailingImages(doc, ["a.png"])).toBe(doc);
  });

  it("is idempotent", () => {
    const once = summarize("Intro\n\n[Image 2]", ["a.png", "b.png"]);
    const twice = appendTrailingImages(once, ["a.png", "b.png"]);

    expect(twice).toBe(once);
    expect(once.content?.filter((node) => node.type === "image")).toHaveLength(
      2,
    );
  });

  it("adds nothing to an empty summary", () => {
    const empty = md2json("", { stripRemoteImages: true });
    expect(appendTrailingImages(empty, ["a.png"])).toBe(empty);

    const onlyBlank: JSONContent = {
      type: "doc",
      content: [{ type: "paragraph" }],
    };
    expect(appendTrailingImages(onlyBlank, ["a.png"])).toBe(onlyBlank);
    // Repère seul sans image à désigner : retiré, la synthèse reste vide.
    expect(summarize("[Image 3]", ["a.png"], ["a.png"]).content).toEqual([
      { type: "paragraph" },
    ]);
  });

  it("returns the same object when there is nothing to add", () => {
    const doc = md2json("Intro", { stripRemoteImages: true });
    expect(appendTrailingImages(doc, [])).toBe(doc);
  });

  it("builds a document valid for the note schema", () => {
    const body = summarize(
      "# Revue\n\n- a\n- [Image 1]\n\n> cité\n\nVoir [Image 3].",
      ["a.png", "b.png", "c.png"],
    );

    expect(() => noteSchema.nodeFromJSON(body).check()).not.toThrow();
  });

  // Versions précédentes, relecture, chat : l'image ajoutée en fin se relit
  // désignée par sa pièce jointe.
  it("round-trips through summaryBodyToMarkdown", () => {
    const body = summarize("# Revue\n\n- a\n- b\n\nVoir [Image 1].", [
      "capture (1).png",
      "schéma.png",
    ]);
    const markdown = summaryBodyToMarkdown(JSON.stringify(body), "json");

    expect(markdown).toContain("Voir \\[Image 1\\].");
    const reparsed = md2json(markdown).content ?? [];
    expect(reparsed.map((node) => node.type)).toEqual([
      "heading",
      "bulletList",
      "paragraph",
      "image",
      "image",
    ]);
    expect(
      reparsed
        .filter((node) => node.type === "image")
        .map((node) => attachmentIdFromImageSrc(node.attrs?.src)),
    ).toEqual(["capture (1).png", "schéma.png"]);
  });
});
