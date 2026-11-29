import { afterEach, describe, expect, it, vi } from "vitest";

import { noteMarkdownForChat, withoutDataImages } from "./chat-note-markdown";

// Image SVG collée depuis du HTML : son adresse `data:` contient des espaces,
// des guillemets et un saut de ligne, que json2md écrit sans chevrons.
const SVG = 'data:image/svg+xml;utf8,<svg xmlns="x" width="1">\n<rect/></svg>';

describe("chat note Markdown without data images (issue 800)", () => {
  // Espions de console.error et de JSON.parse rendus même si un test échoue :
  // un JSON.parse resté simulé casserait les tests suivants.
  afterEach(() => {
    vi.restoreAllMocks();
  });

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

  // Un « ! » précédé d'un nombre impair de barres obliques inverses est
  // échappé : le texte qui suit est un lien, pas une image. Son adresse
  // `data:` est retirée comme celle d'une image ; le « ! » échappé et le
  // texte du lien restent.
  it("strips the data address after an escaped exclamation mark and keeps the text", () => {
    expect(
      withoutDataImages("Texte \\![a](data:image/png;base64,AAAA) fin"),
    ).toBe("Texte \\!a fin");
  });

  it("strips an image whose exclamation mark follows an escaped backslash", () => {
    expect(
      withoutDataImages("Texte \\\\![a](data:image/png;base64,AAAA) fin"),
    ).toBe("Texte \\\\a fin");
  });

  it("strips a data image with an upper-case scheme, bare or in angle brackets", () => {
    expect(
      withoutDataImages(
        "![a](DATA:IMAGE/PNG;BASE64,AAAA) et ![b](<DATA:x>) fin",
      ),
    ).toBe("a et b fin");
  });

  it("strips a data image inside a link and keeps the link", () => {
    expect(
      withoutDataImages(
        "[![Logo](data:image/png;base64,AAAA)](https://exemple.test) fin",
      ),
    ).toBe("[Logo](https://exemple.test) fin");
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
  });

  it("logs only the type of a thrown value that is not an Error", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(JSON, "parse").mockImplementation(() => {
      throw "Rendez-vous confidentiel";
    });

    const result = noteMarkdownForChat("{}", "json", "Instantané");

    expect(result).toBe("Instantané");
    expect(log).toHaveBeenCalledWith(
      "[session] failed to read a summary body",
      "string",
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("Rendez");
  });
});

// Garantie bornée (issue 800) : formes valides en CommonMark que le retrait
// laisse telles quelles, base64 compris. Seul endroit à modifier si l'une
// d'elles est couverte un jour. Les trois premières, json2md ne les écrit pas
// (il échappe `]` dans le texte alternatif et `(`, `)` dans l'adresse, et
// écrit le titre entre guillemets) : elles n'arrivent que d'un corps rendu
// brut (format Markdown hérité, ou corps JSON illisible). Un blanc dans une
// adresse base64, json2md le recopie d'une balise `<img>` collée dont
// l'attribut `src` en contient (le schéma lit l'attribut brut) : il ne se
// distingue pas d'une image non fermée qui s'arrête en fin de ligne. Une
// ligne vide dans le texte alternatif, de même (attribut `alt` collé) : aucun
// texte alternatif ne la traverse.
describe("chat note Markdown, bounded guarantee (issue 800)", () => {
  it.each([
    [
      "paired brackets in the alt text",
      "![a [b] c](data:image/png;base64,AAAA) fin",
    ],
    ["a title in parentheses", "![a](data:image/png;base64,AAAA (Titre)) fin"],
    ["paired parentheses in the address", "![a](data:text/plain,a(b)c) fin"],
    [
      "a blank inside a base64 address",
      "![a](data:image/png;base64,AAAA BBBB) fin",
    ],
    [
      "a blank line in the alt text",
      "![a\n\nb](data:image/png;base64,AAAA) fin",
    ],
  ])("leaves a data image with %s as it is", (_form, markdown) => {
    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  // L'adresse nue s'arrête à la première parenthèse fermante non échappée,
  // comme pour tout lecteur CommonMark : la fin du SVG reste dans le texte.
  it("cuts an SVG address at its first unescaped closing parenthesis", () => {
    expect(
      withoutDataImages('![a](data:image/svg+xml,<svg a="b") c="d"/>) fin'),
    ).toBe('a c="d"/>) fin');
  });

  // L'éditeur n'a ni règle de saisie ni collage qui fasse d'un texte
  // Markdown un nœud image : ce texte reste du texte, que json2md échappe.
  it("keeps an image typed as text in a ProseMirror body", () => {
    const text = "![a](data:image/png;base64,AAAA)";
    const body = JSON.stringify({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });

    expect(noteMarkdownForChat(body, "json", null)).toBe(
      "!\\[a\\](data:image/png;base64,AAAA)",
    );
  });
});
