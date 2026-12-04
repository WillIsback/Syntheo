import { describe, expect, it } from "vitest";

import { json2md } from "@syntheo/editor/markdown";

import { markdownToExportMarkdown } from "./export-utils";

type Node = { type: string; attrs?: Record<string, unknown>; content?: Node[] };

const node =
  (type: string) =>
  (...content: Node[]): Node => ({ type, content });
const doc = node("doc");
const table = node("table");
const tableRow = node("tableRow");
const tableHeader = node("tableHeader");
const tableCell = node("tableCell");
const paragraph = node("paragraph");
const text = (value: string): Node => ({ type: "text", text: value }) as Node;
// Adresse et titre technique que json2md écrit pour une image jointe.
const SRC = 'attachment://x.png "char-editor-width=80"';
const attachedImage = (alt: string): Node => ({
  type: "image",
  attrs: { src: "attachment://x.png", alt },
});

// Image jointe dans une cellule de tableau, telle que json2md l'écrit :
// escapeTableCell y échappe un « <br> » littéral (« \<br> ») et change un saut
// de ligne en « <br> » brut.
function cellMarkdown(alt: string): string {
  return json2md(
    doc(
      table(
        tableRow(tableHeader(paragraph(text("H")))),
        tableRow(tableCell(attachedImage(alt))),
      ),
    ) as Parameters<typeof json2md>[0],
  );
}

// Issue 807 : le chevron du texte alternatif n'est échappé que s'il ne l'est
// pas déjà (nombre pair de barres obliques inverses devant lui), et le
// « <br> » qu'escapeTableCell pose pour un saut de ligne reste un saut de
// ligne dans la cellule.
describe("export .md : texte alternatif d'une image jointe dans un tableau", () => {
  it("garde le « <br> » littéral déjà échappé par la cellule", () => {
    const markdown = cellMarkdown("a<br>b");
    expect(markdown).toBe(`| H |\n| --- |\n| ![a\\<br>b](${SRC}) |`);
    expect(markdownToExportMarkdown(markdown)).toBe(
      "| H |\n| --- |\n| a\\<br>b |",
    );
  });

  it("garde le « <br> » posé pour un saut de ligne", () => {
    const markdown = cellMarkdown("Plan\n# Annexe");
    expect(markdown).toBe(`| H |\n| --- |\n| ![Plan<br># Annexe](${SRC}) |`);
    expect(markdownToExportMarkdown(markdown)).toBe(
      "| H |\n| --- |\n| Plan<br># Annexe |",
    );
  });

  it("échappe encore les autres chevrons de la cellule", () => {
    const markdown = cellMarkdown("<b>Plan</b>");
    expect(markdownToExportMarkdown(markdown)).toBe(
      "| H |\n| --- |\n| \\<b>Plan\\</b> |",
    );
  });
});

describe("export .md : chevron précédé de barres obliques inverses", () => {
  it("n'échappe qu'un chevron précédé d'un nombre pair de barres", () => {
    expect(markdownToExportMarkdown("Voir ![a\\<b](attachment://x.png)")).toBe(
      "Voir a\\<b",
    );
    expect(
      markdownToExportMarkdown("Voir ![a\\\\<b](attachment://x.png)"),
    ).toBe("Voir a\\\\\\<b");
  });

  it("échappe encore un « <br> » hors d'un tableau", () => {
    expect(markdownToExportMarkdown("Voir ![a<br>b](attachment://x.png)")).toBe(
      "Voir a\\<br>b",
    );
  });
});

// Une ligne qui commence par « | » n'est une ligne de tableau que si son
// bloc porte une ligne de séparation (« | --- | ») : ailleurs, un « <br> »
// du texte alternatif reste un texte, échappé.
describe("export .md : ligne en « | » hors d'un tableau", () => {
  it("échappe le « <br> » d'un paragraphe qui commence par « | »", () => {
    const markdown = json2md(
      doc(paragraph(text("| x "), attachedImage("a<br>b"))) as Parameters<
        typeof json2md
      >[0],
    );
    expect(markdown).toBe(`| x ![a<br>b](${SRC})`);
    expect(markdownToExportMarkdown(markdown)).toBe("| x a\\<br>b");
  });

  it("échappe le « <br> » d'une ligne en « | » sans séparation", () => {
    expect(markdownToExportMarkdown("| ![a<br>b](attachment://x.png) |")).toBe(
      "| a\\<br>b |",
    );
  });

  it("échappe le « <br> » d'une ligne suivante du texte alternatif", () => {
    expect(
      markdownToExportMarkdown("| x ![a\nb<br>c](attachment://x.png)"),
    ).toBe("| x a\nb\\<br>c");
  });

  it("garde le saut de cellule d'un tableau dans une liste ou une citation", () => {
    expect(
      markdownToExportMarkdown(
        "- | H |\n  | --- |\n  | ![a<br>b](attachment://x.png) |",
      ),
    ).toBe("- | H |\n  | --- |\n  | a<br>b |");
    expect(
      markdownToExportMarkdown(
        "> | ![a<br>b](attachment://x.png) |\n> | --- |",
      ),
    ).toBe("> | a<br>b |\n> | --- |");
  });
});

describe("export .md : tableau précédé d'une ligne vide", () => {
  it("lit le bloc jusqu'au début du texte", () => {
    expect(
      markdownToExportMarkdown("\n| ![a<br>b](attachment://x.png) |\n| --- |"),
    ).toBe("\n| a<br>b |\n| --- |");
  });
});
