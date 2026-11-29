import { describe, expect, it } from "vitest";

import { noteContentToPortableMarkdown } from "./summary-markdown";

type Node = Record<string, unknown>;

const note = (...content: Node[]) => JSON.stringify({ type: "doc", content });
const node =
  (type: string) =>
  (...content: Node[]) => ({ type, content });
const paragraph = node("paragraph");
const blockquote = node("blockquote");
const bulletList = node("bulletList");
const listItem = node("listItem");
const taskList = node("taskList");
const table = node("table");
const tableRow = node("tableRow");
const tableHeader = node("tableHeader");
const tableCell = node("tableCell");
const taskItem = (...content: Node[]) => ({
  type: "taskItem",
  attrs: { checked: false },
  content,
});
const text = (value: string) => ({ type: "text", text: value });
// Image sans adresse ni pièce jointe : seul son texte alternatif reste.
const lostImage = (alt: string) => ({ type: "image", attrs: { alt } });

// Issue 807 : l'image d'une note est un bloc. Sans adresse, son texte
// alternatif prend sa place dans un paragraphe, sauf au fil d'un bloc de texte.
// Un texte nu dans une cellule vidait toute la section exportée ; dans une
// liste ou une citation, il était collé au bloc suivant.
describe("noteContentToPortableMarkdown : structure autour d'une image sans adresse", () => {
  it("garde le texte, le tableau et la cellule autour d'une image de cellule", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(text("Avant")),
        table(
          tableRow(tableHeader(paragraph(text("H")))),
          tableRow(tableCell(lostImage("Schéma"))),
        ),
        paragraph(text("Après")),
      ),
    );

    expect(markdown).toBe("Avant\n\n| H |\n| --- |\n| Schéma |\n\nAprès");
  });

  it("garde un paragraphe à part dans un élément de liste", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        bulletList(
          listItem(
            paragraph(text("Point")),
            lostImage("Schéma"),
            paragraph(text("Suite")),
          ),
        ),
      ),
    );

    expect(markdown).toBe("- Point\n\n  Schéma\n\n  Suite");
  });

  it("garde un paragraphe à part dans une tâche", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        taskList(
          taskItem(
            paragraph(text("Point")),
            lostImage("Schéma"),
            paragraph(text("Suite")),
          ),
        ),
      ),
    );

    expect(markdown).toBe("- [ ] Point\n\n  Schéma\n\n  Suite");
  });

  it("met le texte dans le paragraphe de tête vide d'un élément de liste", () => {
    const markdown = noteContentToPortableMarkdown(
      note(bulletList(listItem(paragraph(), lostImage("Schéma")))),
    );

    expect(markdown).toBe("- Schéma");
  });

  it("garde le texte, le tableau et l'en-tête autour d'une image d'en-tête", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        table(
          tableRow(tableHeader(lostImage("Schéma")), tableHeader(paragraph())),
          tableRow(tableCell(paragraph(text("A"))), tableCell(paragraph())),
        ),
      ),
    );

    expect(markdown).toBe("| Schéma |  |\n| --- | --- |\n| A |  |");
  });

  it("met le texte dans le paragraphe de tête vide d'une tâche", () => {
    const markdown = noteContentToPortableMarkdown(
      note(taskList(taskItem(paragraph(), lostImage("Schéma")))),
    );

    expect(markdown).toBe("- [ ] Schéma");
  });

  it("échappe en début de ligne le texte alternatif d'une image de citation", () => {
    const markdown = noteContentToPortableMarkdown(
      note(blockquote(lostImage("# Organigramme"), paragraph(text("Légende")))),
    );

    expect(markdown).toBe("> \\# Organigramme\n>\n> Légende");
  });

  it("laisse le texte alternatif nu au fil d'un paragraphe ou d'un titre", () => {
    const markdown = noteContentToPortableMarkdown(
      note(paragraph(text("Voir "), lostImage("Schéma"), text(" ci-dessous")), {
        type: "heading",
        attrs: { level: 2 },
        content: [lostImage("Plan")],
      }),
    );

    expect(markdown).toBe("Voir Schéma ci-dessous\n\n## Plan");
  });

  it("retire sans laisser de paragraphe vide une image sans texte alternatif", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(text("Avant")),
        table(
          tableRow(tableHeader(paragraph(text("H")))),
          tableRow(tableCell(lostImage(""), paragraph(text("Cellule")))),
        ),
        blockquote(lostImage(""), paragraph(text("Citation"))),
      ),
    );

    expect(markdown).toBe("Avant\n\n| H |\n| --- |\n| Cellule |\n\n> Citation");
  });
});
