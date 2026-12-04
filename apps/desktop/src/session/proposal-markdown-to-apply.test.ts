import { describe, expect, it } from "vitest";

import { md2json } from "@syntheo/editor/markdown";

import {
  proposalDocument,
  proposalMarkdownToApply,
} from "./proposal-attachment-images";

// Markdown final d'une proposition (issue 800) : la relecture l'affiche et
// l'application le donne à md2json. Une image que md2json ne garderait pas
// (identifiant inconnu, fichier qui n'est pas une image, adresse distante,
// file:, data: hors image) y est déjà réduite à son texte alternatif, sans
// quoi la relecture montrerait une image (cassée) que l'application
// n'enregistre pas.

const body = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "image",
      attrs: { attachmentId: "capture 1.png", alt: "Tableau", editorWidth: 40 },
    },
  ],
});
const context = { body, knownIds: new Set(["capture 1.png", "capture 2.png"]) };
const PIXEL = "data:image/png;base64,iVBORw0KGgo=";
// Adresse data: de taille réelle (plus de 3 Ko), au-delà de toute borne de
// longueur d'un motif.
const PHOTO = `data:image/jpeg;base64,${"/9j/4AAQSkZJRgABAQ".repeat(300)}`;

function images(doc: unknown): unknown[] {
  const found: unknown[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const { type, attrs, content } = node as {
      type?: string;
      attrs?: unknown;
      content?: unknown[];
    };
    if (type === "image") found.push(attrs);
    content?.forEach(visit);
  };
  visit(doc);
  return found;
}

describe("proposalMarkdownToApply", () => {
  it.each([
    ["a file of the folder that is not an image", "attachment://notes.pdf"],
    ["a missing identifier", "attachment://absente.png"],
    ["a remote address", "https://exemple.test/a.png"],
    ["a local file", "file:///tmp/a.png"],
    ["data that is not an image", "data:text/html;base64,PGI+"],
    ["an escaping identifier", "attachment://..%2F..%2Fsecret"],
  ])("reduces %s to its alt text", (_label, destination) => {
    const markdown = proposalMarkdownToApply(
      `Voir ![Rapport](${destination}) ici`,
      context,
    );
    expect(markdown).toBe("Voir Rapport ici");
    expect(images(md2json(markdown, { stripRemoteImages: true }))).toEqual([]);
  });

  it("reduces an unmatched image even when the session knows no image", () => {
    expect(
      proposalMarkdownToApply("![Rapport](attachment://notes.pdf)", {
        body: null,
        knownIds: new Set(),
      }),
    ).toBe("Rapport");
  });

  it("keeps a known attachment and reduces a data image the note lacks", () => {
    // La relecture n'affiche pas une image data: (Streamdown en refuse
    // l'adresse) : l'application ne l'écrit donc pas non plus (issue 800).
    const markdown = proposalMarkdownToApply(
      `![Capture](attachment://capture%202.png)\n\n![Pixel](${PIXEL})`,
      context,
    );
    expect(markdown).toBe(`![Capture](attachment://capture%202.png)\n\nPixel`);
    expect(images(proposalDocument(markdown, context))).toHaveLength(1);
  });

  it("keeps a data image that the note already holds", () => {
    const withPixel = {
      ...context,
      body: JSON.stringify({
        type: "doc",
        content: [{ type: "image", attrs: { src: PIXEL, alt: "Pixel" } }],
      }),
    };
    const markdown = proposalMarkdownToApply(
      `Avant\n\n![Pixel](${PIXEL})`,
      withPixel,
    );
    expect(markdown).toBe(`Avant\n\n![Pixel](${PIXEL})`);
    expect(images(proposalDocument(markdown, withPixel))).toEqual([
      expect.objectContaining({ src: PIXEL }),
    ]);
  });

  it("reduces a raw HTML image to its alt text, outside code only", () => {
    const markdown = proposalMarkdownToApply(
      'Voir <img src="attachment://capture%201.png" alt="Tableau *v2*"> ici\n\n`<img alt="x">`',
      context,
    );
    expect(markdown).toBe('Voir Tableau \\*v2\\* ici\n\n`<img alt="x">`');
    expect(JSON.stringify(proposalDocument(markdown, context))).toContain(
      '"text":"Voir Tableau *v2* ici"',
    );
  });

  it("reduces a reference image to its alt text", () => {
    const markdown = proposalMarkdownToApply(
      "![Doc][d] puis ![Vue][] et ![Plan]\n\n[d]: attachment://rapport.pdf\n[vue]: attachment://capture%201.png\n[plan]: https://exemple.test/p.png",
      context,
    );
    expect(markdown.split("\n\n")[0]).toBe("Doc puis Vue et Plan");
    expect(images(proposalDocument(markdown, context))).toEqual([]);
  });

  it("leaves a shortcut without definition and code untouched", () => {
    expect(proposalMarkdownToApply("Note ![sic] et `![a][b]`", context)).toBe(
      "Note ![sic] et `![a][b]`",
    );
  });

  it("writes the alt text as text, never as a link or an image", () => {
    const markdown = proposalMarkdownToApply(
      "![[lien](https://exemple.test) *v2*](https://exemple.test/a.png)",
      context,
    );
    const doc = JSON.stringify(proposalDocument(markdown, context));
    expect(doc).not.toContain("exemple.test");
    expect(doc).not.toContain('"type":"link"');
    expect(doc).toContain('"text":"lien *v2*"');
  });

  it("leaves an unmatched image written inside code untouched", () => {
    expect(
      proposalMarkdownToApply(
        "`![Rapport](attachment://notes.pdf)`\n\n```\n![x](https://a.test)\n```",
        context,
      ),
    ).toBe(
      "`![Rapport](attachment://notes.pdf)`\n\n```\n![x](https://a.test)\n```",
    );
  });

  it("drops an unmatched image without alt text", () => {
    expect(
      proposalMarkdownToApply("Avant ![](https://exemple.test/a.png)", context),
    ).toBe("Avant ");
  });

  it.each([
    ["a real-sized data image", `![Photo](${PHOTO})`, "Photo"],
    [
      "a real-sized data image in angle brackets",
      `![Photo](<${PHOTO}>)`,
      "Photo",
    ],
    [
      "a real-sized data image after many spaces",
      `![Photo](${" ".repeat(300)}${PHOTO})`,
      "Photo",
    ],
    [
      "an image with a very long alt text",
      `![${"a".repeat(1500)}](attachment://notes.pdf)`,
      "a".repeat(1500),
    ],
    [
      "a data image with a very long title",
      `![Photo](${PIXEL} "${"t".repeat(3000)}")`,
      "Photo",
    ],
    ["a very long raw HTML image", `<img alt="Photo" src="${PHOTO}">`, "Photo"],
  ])("reduces %s to its alt text", (_label, image, alt) => {
    const markdown = proposalMarkdownToApply(`Avant\n\n${image}`, context);
    expect(markdown).toBe(`Avant\n\n${alt}`);
    expect(images(proposalDocument(markdown, context))).toEqual([]);
  });

  it("keeps a real-sized data image that the note already holds", () => {
    const withPhoto = {
      ...context,
      body: JSON.stringify({
        type: "doc",
        content: [{ type: "image", attrs: { src: PHOTO, alt: "Photo" } }],
      }),
    };
    const markdown = proposalMarkdownToApply(`![Photo](${PHOTO})`, withPhoto);
    expect(markdown).toBe(`![Photo](${PHOTO})`);
    expect(images(proposalDocument(markdown, withPhoto))).toEqual([
      expect.objectContaining({ src: PHOTO }),
    ]);
  });

  // La relecture lit le HTML (rehype-raw) : un commentaire est invisible et
  // un bloc HTML montre son Markdown comme du texte. md2json ne lit pas le
  // HTML et y trouverait une image : elle est réduite (issue 800).
  it.each([
    ["an HTML comment", "<!-- ![Tableau](attachment://capture%201.png) -->"],
    [
      "an inline HTML comment",
      "Texte <!-- ![Tableau](attachment://capture%201.png) --> suite",
    ],
    [
      "an HTML block",
      "<div>\n![Tableau](attachment://capture%201.png)\n</div>",
    ],
    [
      "an HTML block with a lone tag",
      '<section class="x">\n\n<div>\n![Tableau](<>)\n</div>',
    ],
  ])("writes no image hidden in %s", (_label, proposed) => {
    const markdown = proposalMarkdownToApply(proposed, context);
    expect(markdown).not.toContain("![");
    expect(images(proposalDocument(markdown, context))).toEqual([]);
  });

  // Un bloc HTML de commentaire (type 2 de CommonMark) ne se termine qu'à une
  // ligne qui contient « --> » : « --!> » ne le ferme pas, et l'image écrite
  // après reste dans le bloc, montrée en texte par la relecture.
  it("does not end an HTML comment block at --!>", () => {
    const markdown = proposalMarkdownToApply(
      "<!-- note --!>\n![Tableau](attachment://capture%201.png)\n-->",
      context,
    );
    expect(markdown).not.toContain("![");
    expect(images(proposalDocument(markdown, context))).toEqual([]);
  });

  it("keeps an image after a closed HTML block or comment", () => {
    const markdown = proposalMarkdownToApply(
      "<div>\nBloc\n</div>\n\n<!-- note -->\n\n![Tableau](<>)",
      context,
    );
    expect(images(proposalDocument(markdown, context))).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
  });
});
