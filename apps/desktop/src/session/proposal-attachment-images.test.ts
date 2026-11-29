import { describe, expect, it } from "vitest";

import { md2json } from "@syntheo/editor/markdown";

import {
  restoreSharedAttachmentImages,
  withProposalAttachmentImages,
} from "./proposal-attachment-images";

function body(...images: Array<Record<string, unknown>>): string {
  return JSON.stringify({
    type: "doc",
    content: images.map((attrs) => ({ type: "image", attrs })),
  });
}

describe("withProposalAttachmentImages", () => {
  const note = body({
    attachmentId: "capture 1.png",
    alt: "Tableau",
    editorWidth: 40,
  });

  it("leaves Markdown without images, or a note without images, unchanged", () => {
    expect(withProposalAttachmentImages("Texte seul", note)).toBe("Texte seul");
    expect(withProposalAttachmentImages("![Tableau]()", body())).toBe(
      "![Tableau]()",
    );
    expect(withProposalAttachmentImages("![Tableau]()", "pas du JSON")).toBe(
      "![Tableau]()",
    );
  });

  it("keeps the width title of the chat form", () => {
    expect(
      withProposalAttachmentImages('![Tableau]( "char-editor-width=60")', note),
    ).toBe('![Tableau](attachment://capture%201.png "char-editor-width=60")');
  });

  it("adds the note width only when asked and when the Markdown has none", () => {
    expect(withProposalAttachmentImages("![Tableau](<>)", note)).toBe(
      "![Tableau](attachment://capture%201.png)",
    );
    expect(
      withProposalAttachmentImages("![Tableau](<>)", note, {
        restoreWidths: true,
      }),
    ).toBe('![Tableau](attachment://capture%201.png "char-editor-width=40")');
    expect(
      withProposalAttachmentImages('![Tableau]( "Légende")', note, {
        restoreWidths: true,
      }),
    ).toBe(
      '![Tableau](attachment://capture%201.png "char-editor-width=40|Légende")',
    );
    expect(
      withProposalAttachmentImages(
        '![Tableau](attachment://capture%201.png "char-editor-width=70")',
        note,
        { restoreWidths: true },
      ),
    ).toBe('![Tableau](attachment://capture%201.png "char-editor-width=70")');
  });

  it("matches an escaped alt text and an image inside a list", () => {
    const escaped = body({ attachmentId: "a.png", alt: "Plan [v2]" });
    expect(
      withProposalAttachmentImages("- Point\n- ![Plan [v2\\]]()", escaped),
    ).toBe("- Point\n- ![Plan [v2\\]](attachment://a.png)");
  });

  it("matches an unknown attachment:// image by its alt text", () => {
    // Un agent qui recopie l'UUID de `attachments[].id` au lieu du nom de
    // fichier : l'image est retrouvée par son texte alternatif.
    expect(
      withProposalAttachmentImages(
        "![Tableau](attachment://5f0c8a3e-0000-4000-8000-000000000000)",
        note,
      ),
    ).toBe("![Tableau](attachment://capture%201.png)");
  });

  it("never rewrites an identifier known from the session list", () => {
    expect(
      withProposalAttachmentImages(
        "![Tableau](attachment://capture%202.png)",
        note,
        { knownIds: new Set(["capture 2.png"]) },
      ),
    ).toBe("![Tableau](attachment://capture%202.png)");
  });

  it("keeps both images when the proposal only reorders them", () => {
    // Issue 800 : l'image qui remonte n'est plus perdue au profit de son
    // seul texte alternatif.
    const two = body(
      { attachmentId: "a.png", alt: "Alpha" },
      { attachmentId: "b.png", alt: "Beta" },
    );
    expect(withProposalAttachmentImages("![Beta]()\n\n![Alpha]()", two)).toBe(
      "![Beta](attachment://b.png)\n\n![Alpha](attachment://a.png)",
    );
  });

  it("never assigns the same note image twice", () => {
    const one = body({ attachmentId: "a.png", alt: "Alpha" });
    expect(withProposalAttachmentImages("![Alpha]()\n\n![Alpha]()", one)).toBe(
      "![Alpha](attachment://a.png)\n\n![Alpha]()",
    );
  });

  it("leaves images inside fenced code blocks and inline code untouched", () => {
    const one = body({ attachmentId: "a.png", alt: "x" });
    const backticks = "```md\n![x]()\n```\n\n![x]()";
    expect(withProposalAttachmentImages(backticks, one)).toBe(
      "```md\n![x]()\n```\n\n![x](attachment://a.png)",
    );
    const tildes = "~~~\n![x]()\n~~~\n\n![x]()";
    expect(withProposalAttachmentImages(tildes, one)).toBe(
      "~~~\n![x]()\n~~~\n\n![x](attachment://a.png)",
    );
    const inline = "Syntaxe `![x]()` puis ``![x]()`` et ![x]()";
    expect(withProposalAttachmentImages(inline, one)).toBe(
      "Syntaxe `![x]()` puis ``![x]()`` et ![x](attachment://a.png)",
    );
  });

  it("does not take an explicit identifier written inside code as used", () => {
    const one = body({ attachmentId: "a.png", alt: "x" });
    expect(
      withProposalAttachmentImages("`![x](attachment://a.png)`\n\n![x]()", one),
    ).toBe("`![x](attachment://a.png)`\n\n![x](attachment://a.png)");
  });

  it("does not take escaped backticks for code", () => {
    const one = body({ attachmentId: "a.png", alt: "x" });
    expect(withProposalAttachmentImages("\\`a ![x]() b\\`", one)).toBe(
      "\\`a ![x](attachment://a.png) b\\`",
    );
  });

  it("keeps an image whose alt text contains inline code", () => {
    const one = body({ attachmentId: "a.png", alt: "a `b` c" });
    expect(withProposalAttachmentImages("![a `b` c]()", one)).toBe(
      "![a `b` c](attachment://a.png)",
    );
  });

  it("treats an unclosed fence as code until the end", () => {
    const one = body({ attachmentId: "a.png", alt: "x" });
    expect(withProposalAttachmentImages("```\n![x]()", one)).toBe(
      "```\n![x]()",
    );
  });

  it("produces Markdown that md2json turns back into the note image", () => {
    const markdown = withProposalAttachmentImages("![Tableau](<>)", note, {
      restoreWidths: true,
    });
    const doc = md2json(markdown, {
      stripRemoteImages: true,
      attachmentIds: new Set(["capture 1.png"]),
    });
    expect(JSON.stringify(doc)).toContain('"attachmentId":"capture 1.png"');
    expect(JSON.stringify(doc)).toContain('"editorWidth":40');
  });
});

describe("restoreSharedAttachmentImages", () => {
  it("only touches images that the note marked as shared", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "image", attrs: { attachmentId: "logo.png" } },
        { type: "image", attrs: { attachmentId: "capture 1.png" } },
      ],
    };
    const note = body(
      { sharedAttachmentId: "logo.png" },
      { attachmentId: "capture 1.png" },
    );
    expect(restoreSharedAttachmentImages(doc, note)).toEqual({
      type: "doc",
      content: [
        {
          type: "image",
          attrs: { attachmentId: null, sharedAttachmentId: "logo.png" },
        },
        { type: "image", attrs: { attachmentId: "capture 1.png" } },
      ],
    });
    expect(restoreSharedAttachmentImages(doc, body())).toBe(doc);
  });
});
