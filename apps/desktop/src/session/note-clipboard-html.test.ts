import { describe, expect, it } from "vitest";

import { clipboardImageIds, noteClipboardHtml } from "./note-clipboard-html";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

const text = (value: string, marks?: unknown[]) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const paragraph = (...content: unknown[]) => ({ type: "paragraph", content });
const doc = (...content: unknown[]) => ({ type: "doc", content });
const image = (attrs: Record<string, unknown>) => ({ type: "image", attrs });

describe("noteClipboardHtml", () => {
  it("renders the editor document, not its Markdown", () => {
    const html = noteClipboardHtml(
      doc(
        { type: "heading", attrs: { level: 2 }, content: [text("Décisions")] },
        paragraph(
          text("Gras", [{ type: "bold" }]),
          text(" souligné", [{ type: "underline" }]),
          text(" surligné", [{ type: "highlight" }]),
          text(" barré", [{ type: "strike" }]),
          { type: "mention-@", attrs: { id: "p1", label: "Hélène" } },
        ),
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [paragraph(text("Fait"))],
            },
          ],
        },
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [
                { type: "tableHeader", content: [paragraph(text("A"))] },
                {
                  type: "tableCell",
                  attrs: { colspan: 2 },
                  content: [paragraph(text("<b>"))],
                },
              ],
            },
          ],
        },
      ),
      new Map(),
    );

    expect(html).toBe(
      "<h2>Décisions</h2>" +
        "<p><strong>Gras</strong><u> souligné</u><mark> surligné</mark><s> barré</s>Hélène</p>" +
        '<ul><li><input type="checkbox" disabled checked><p>Fait</p></li></ul>' +
        '<table><tbody><tr><th><p>A</p></th><td colspan="2"><p>&lt;b&gt;</p></td></tr></tbody></table>',
    );
    expect(html).not.toContain("<mention");
    expect(html).not.toContain("==");
  });

  it("puts a read attachment image as data and every other image as its alt text", () => {
    const html = noteClipboardHtml(
      doc(
        paragraph(text("Avant")),
        image({ attachmentId: "capture.png", alt: "Capture" }),
        image({ sharedAttachmentId: "partage.png", alt: "Partagée" }),
        image({ src: "https://example.org/x.png", alt: "Distante" }),
        image({ src: "file:///home/a/x.png", alt: "Locale" }),
        image({ src: "asset://localhost/x.png", alt: "Asset" }),
        image({ src: PNG, alt: "Générée" }),
        image({ attachmentId: "absente.png", alt: "Non lue" }),
        image({ attachmentId: "sans-alt.png" }),
      ),
      new Map([
        ["capture.png", PNG],
        // Une adresse qui n'est pas une image `data:` n'est jamais écrite.
        ["partage.png", "file:///home/a/partage.png"],
      ]),
    );

    expect(html).toBe(
      "<p>Avant</p>" +
        `<p><img alt="Capture" src="${PNG}"></p>` +
        "<p>Partagée</p><p>Distante</p><p>Locale</p><p>Asset</p>" +
        "<p>Générée</p><p>Non lue</p>",
    );
    for (const address of ["http", "file:", "asset:", "attachment:", "/home"]) {
      expect(html).not.toContain(address);
    }
  });

  it("keeps an inline image's alt text in its sentence", () => {
    expect(
      noteClipboardHtml(
        doc(paragraph(text("Voir "), image({ alt: "le <plan>" }), text("."))),
        new Map(),
      ),
    ).toBe("<p>Voir le &lt;plan&gt;.</p>");
  });

  it("drops unsafe link targets and file addresses", () => {
    const html = noteClipboardHtml(
      doc(
        paragraph(
          text("site", [
            { type: "link", attrs: { href: "https://example.org" } },
          ]),
          text(" script", [
            { type: "link", attrs: { href: "javascript:alert(1)" } },
          ]),
          text(" fichier", [
            { type: "link", attrs: { href: "file:///etc/passwd" } },
          ]),
        ),
        { type: "clip", attrs: { src: "/home/a/clips/demo.mp4" } },
        {
          type: "fileAttachment",
          attrs: { name: "devis.pdf", path: "/home/a/devis.pdf" },
        },
      ),
      new Map(),
    );

    expect(html).toBe(
      '<p><a href="https://example.org">site</a> script fichier</p>' +
        "<p>devis.pdf</p>",
    );
  });

  it("lists attachment images once, in document order", () => {
    expect(
      clipboardImageIds(
        doc(
          image({ attachmentId: "b.png" }),
          paragraph(image({ attachmentId: "a.png" })),
          image({ sharedAttachmentId: "s.png", attachmentId: "b.png" }),
          image({ attachmentId: "b.png" }),
          image({ src: PNG }),
        ),
      ),
    ).toEqual(["b.png", "a.png", "s.png"]);
  });
});
