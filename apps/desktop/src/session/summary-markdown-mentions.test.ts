import { describe, expect, it } from "vitest";

import { noteContentToPortableMarkdown } from "./summary-markdown";

import {
  buildMarkdownExport,
  buildTextExport,
} from "~/session/components/outer-header/overflow/export-document";

// Issue 938 : une mention @ s'exporte en « @Nom », comme à l'écran, jamais
// en balise brute <mention data-id=…>.

const mention = (label: string, marks?: Array<{ type: string }>) => ({
  type: "mention-@",
  attrs: { id: "personne-1", type: "human", label },
  ...(marks ? { marks } : {}),
});

const note = (...inline: object[]) =>
  JSON.stringify({
    type: "doc",
    content: [{ type: "paragraph", content: inline }],
  });

describe("noteContentToPortableMarkdown, mentions", () => {
  it("écrit une mention en @Nom", () => {
    expect(
      noteContentToPortableMarkdown(
        note({ type: "text", text: "Point avec " }, mention("Camille Durand"), {
          type: "text",
          text: " demain.",
        }),
      ).trim(),
    ).toBe("Point avec @Camille Durand demain.");
  });

  it("garde la mise en forme autour de la mention", () => {
    expect(
      noteContentToPortableMarkdown(
        note(mention("Camille", [{ type: "bold" }])),
      ).trim(),
    ).toBe("**@Camille**");
  });

  it("retire une mention sans nom", () => {
    expect(
      noteContentToPortableMarkdown(
        note({ type: "text", text: "Avec " }, mention("")),
      ).trim(),
    ).toBe("Avec");
  });

  it("n'écrit aucune balise dans les exports Markdown et texte", () => {
    const memoMd = noteContentToPortableMarkdown(
      note({ type: "text", text: "Voir " }, mention("Camille Durand")),
    );
    const doc = {
      title: "Réunion",
      createdAt: null,
      participants: [],
      duration: null,
      memoMd,
      summaryMd: null,
      transcript: null,
    };

    for (const exported of [buildMarkdownExport(doc), buildTextExport(doc)]) {
      expect(exported).toContain("Voir @Camille Durand");
      expect(exported).not.toContain("<mention");
    }
  });
});
