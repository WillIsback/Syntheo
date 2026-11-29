import { describe, expect, it } from "vitest";

import { withProposalAttachmentImages } from "./proposal-attachment-images";

// Replis du rapprochement (issue 800).

function body(...images: Array<Record<string, unknown>>): string {
  return JSON.stringify({
    type: "doc",
    content: images.map((attrs) => ({ type: "image", attrs })),
  });
}

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

describe("withProposalAttachmentImages, image de la note sans identifiant", () => {
  it("does not let a data image of the note absorb a free attachment", () => {
    // La proposition retire l'image data: et garde la capture : sans
    // identifiant, l'image data: ne peut pas être rapprochée, elle ne doit
    // pas prendre la place de la capture.
    const note = body(
      { src: PIXEL, alt: "" },
      { attachmentId: "a.png", alt: "" },
    );
    expect(withProposalAttachmentImages("Texte\n\n![]()", note)).toBe(
      "Texte\n\n![](attachment://a.png)",
    );
  });

  it("still keeps a data image that the note holds next to an attachment", () => {
    const note = body(
      { src: PIXEL, alt: "" },
      { attachmentId: "a.png", alt: "" },
    );
    expect(
      withProposalAttachmentImages(`![](${PIXEL})\n\n![]()`, note, {
        reduceUnmatched: true,
      }),
    ).toBe(`![](${PIXEL})\n\n![](attachment://a.png)`);
  });

  it("never turns a proposed data image into a note attachment", () => {
    const note = body({ attachmentId: "a.png", alt: "" });
    expect(withProposalAttachmentImages(`![](${PIXEL})\n\n![]()`, note)).toBe(
      `![](${PIXEL})\n\n![](attachment://a.png)`,
    );
  });
});

describe("withProposalAttachmentImages, image du chat légendée", () => {
  it("falls back on the order of the free note images for a new alt text", () => {
    // L'utilisateur a demandé de légender les images : le chat les renvoie
    // sans adresse, avec un texte alternatif que la note ne porte pas.
    const note = body(
      { attachmentId: "a.png", alt: "", editorWidth: 40 },
      { attachmentId: "b.png", alt: "", editorWidth: 60 },
    );
    expect(
      withProposalAttachmentImages(
        '![Tableau blanc]( "char-editor-width=40")\n\n![Plan]( "char-editor-width=60")',
        note,
      ),
    ).toBe(
      '![Tableau blanc](attachment://a.png "char-editor-width=40")\n\n![Plan](attachment://b.png "char-editor-width=60")',
    );
  });

  it("leaves to a later image of the proposal the note image of its alt text", () => {
    const note = body(
      { attachmentId: "a.png", alt: "Alpha" },
      { attachmentId: "b.png", alt: "" },
    );
    expect(
      withProposalAttachmentImages("![Légende]()\n\n![Alpha]()", note),
    ).toBe("![Légende](attachment://b.png)\n\n![Alpha](attachment://a.png)");
  });

  it("does not fall back for an image with an address", () => {
    const note = body({ attachmentId: "a.png", alt: "" });
    expect(
      withProposalAttachmentImages(
        "![Légende](https://exemple.test/a.png)",
        note,
        { reduceUnmatched: true },
      ),
    ).toBe("Légende");
  });

  it("does not bring back an omitted image under the alt of a used one", () => {
    // Le second « Graphique » désigne une image déjà prise : pas de repli,
    // la photo que la proposition retire ne revient pas.
    const note = body(
      { attachmentId: "a.png", alt: "Graphique" },
      { attachmentId: "b.png", alt: "Photo" },
    );
    expect(
      withProposalAttachmentImages("![Graphique]()\n\n![Graphique]()", note, {
        reduceUnmatched: true,
        restoreWidths: true,
      }),
    ).toBe("![Graphique](attachment://a.png)\n\nGraphique");
  });

  it("does not put a removed attachment where a data image of the note stood", () => {
    // Le texte alternatif « logo » est celui de l'image data: de la note :
    // pas de repli sur la capture que la proposition retire.
    const note = body(
      { src: PIXEL, alt: "logo" },
      { attachmentId: "c.png", alt: "chart" },
    );
    expect(
      withProposalAttachmentImages("Logo : ![logo]()", note, {
        reduceUnmatched: true,
      }),
    ).toBe("Logo : logo");
  });

  it("captions the second of two uncaptioned images when the first is kept", () => {
    const note = body(
      { attachmentId: "a.png", alt: "" },
      { attachmentId: "b.png", alt: "" },
    );
    expect(
      withProposalAttachmentImages("![]()\n\n![légende]()", note, {
        reduceUnmatched: true,
      }),
    ).toBe("![](attachment://a.png)\n\n![légende](attachment://b.png)");
  });

  it("reduces the new image when no note image is free", () => {
    const note = body({ attachmentId: "a.png", alt: "Alpha" });
    expect(
      withProposalAttachmentImages("![Alpha]()\n\n![Légende]()", note, {
        reduceUnmatched: true,
      }),
    ).toBe("![Alpha](attachment://a.png)\n\nLégende");
  });
});
