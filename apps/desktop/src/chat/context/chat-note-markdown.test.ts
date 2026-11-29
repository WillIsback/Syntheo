import { describe, expect, it, vi } from "vitest";

import { noteMarkdownForChat, withoutDataImages } from "./chat-note-markdown";

// Image SVG collée depuis du HTML : son adresse `data:` contient des espaces,
// des guillemets et un saut de ligne, que json2md écrit sans chevrons.
const SVG = 'data:image/svg+xml;utf8,<svg xmlns="x" width="1">\n<rect/></svg>';

describe("chat note Markdown without data images (issue 800)", () => {
  it("keeps only the alt text of a data image whose address contains spaces", () => {
    const markdown = `Avant ![Schéma](${SVG} "char-editor-width=60") après\n\nSuite`;

    const result = withoutDataImages(markdown);

    expect(result).toBe("Avant Schéma après\n\nSuite");
  });

  it("strips a data image with a title holding parentheses", () => {
    const markdown = `![Logo](data:image/svg+xml;utf8,<svg a="b"></svg> "char-editor-width=40|Logo (v2)") fin`;

    expect(withoutDataImages(markdown)).toBe("Logo fin");
  });

  it("strips a data image with escaped parentheses in its address", () => {
    const markdown = `![Forme](data:image/svg+xml;utf8,<svg style="a:url\\(x\\)"/>) fin`;

    expect(withoutDataImages(markdown)).toBe("Forme fin");
  });

  it("leaves attachment images and following text untouched", () => {
    const markdown = `![Pixel](data:image/png;base64,AAAA) puis ![Tableau](attachment://capture%201.png "char-editor-width=60") (note)`;

    expect(withoutDataImages(markdown)).toBe(
      'Pixel puis ![Tableau](attachment://capture%201.png "char-editor-width=60") (note)',
    );
  });

  // Comportements fixés (issue 800) : le retrait ne lit pas le Markdown en
  // entier, il ne distingue donc pas le code du texte ; le texte alternatif
  // est rendu brut (il peut devenir une structure de bloc) ; une image sans
  // texte alternatif disparaît sans trace.
  it("strips a data image written inside inline code too", () => {
    expect(
      withoutDataImages("Exemple `![Pixel](data:image/png;base64,AAAA)`"),
    ).toBe("Exemple `Pixel`");
  });

  it("returns the raw alt text, which may read as a block structure", () => {
    expect(
      withoutDataImages("![# Titre \\]](data:image/png;base64,AAAA)"),
    ).toBe("# Titre \\]");
  });

  it("leaves no trace of a data image without alt text", () => {
    expect(
      withoutDataImages("Avant ![](data:image/png;base64,AAAA) après"),
    ).toBe("Avant  après");
  });

  it("removes a spaced data address from a ProseMirror summary body", () => {
    const body = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
        { type: "image", attrs: { src: SVG, alt: "Schéma", editorWidth: 60 } },
      ],
    });

    const result = noteMarkdownForChat(body, "json", null);

    expect(result).toContain("Schéma");
    expect(result).not.toContain("data:");
    expect(result).not.toContain("<svg");
  });

  // Atteint à chaque message du chat pour un corps illisible : l'erreur de
  // JSON.parse de V8 cite le début du corps, le journal n'en garde que le nom.
  it("falls back on an unreadable body without logging its content", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = noteMarkdownForChat(
      "Rendez-vous confidentiel",
      "json",
      "Instantané",
    );

    expect(result).toBe("Instantané");
    expect(log).toHaveBeenCalledWith(
      "[session] failed to read a summary body",
      "SyntaxError",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("Rendez");
    log.mockRestore();
  });
});
