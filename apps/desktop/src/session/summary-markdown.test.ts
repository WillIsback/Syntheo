import { describe, expect, it, vi } from "vitest";

import { noteContentToPortableMarkdown } from "./summary-markdown";

type Node = Record<string, unknown>;

const note = (...content: Node[]) => JSON.stringify({ type: "doc", content });
const paragraph = (...content: Node[]) => ({ type: "paragraph", content });
const text = (value: string) => ({ type: "text", text: value });
const image = (attrs: Node) => ({ type: "image", attrs });

// Issue 807 : Markdown d'une note pour les sorties texte (export Markdown,
// texte, Org, PDF). Une image jointe y garde l'identifiant de sa pièce jointe.
describe("noteContentToPortableMarkdown", () => {
  it("désigne une image jointe par attachment:// et son identifiant encodé", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(text("Avant")),
        image({
          alt: "Tableau des ventes",
          attachmentId: "capture 1 (v2).png",
          editorWidth: 60,
        }),
      ),
    );

    expect(markdown).toContain(
      '![Tableau des ventes](attachment://capture%201%20%28v2%29.png "char-editor-width=60")',
    );
    expect(markdown).not.toContain("![]()");
    expect(markdown).not.toMatch(/\]\(\s*"/);
  });

  it("préfère sharedAttachmentId, comme l'affichage de la note", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(
          image({
            alt: "Plan",
            attachmentId: "local.png",
            sharedAttachmentId: "partage.png",
          }),
        ),
      ),
    );

    expect(markdown).toContain("(attachment://partage.png");
    expect(markdown).not.toContain("local.png");
  });

  it("garde une image jointe au texte alternatif vide", () => {
    const markdown = noteContentToPortableMarkdown(
      note(paragraph(image({ alt: "", attachmentId: "photo.jpg" }))),
    );

    expect(markdown).toContain("![](attachment://photo.jpg");
  });

  it("réduit à son texte alternatif une image sans adresse ni pièce jointe", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(text("Voir "), image({ alt: "Schéma" }), text(" ci-dessus")),
        image({ alt: "Organigramme", src: null }),
      ),
    );

    expect(markdown).toContain("Voir Schéma ci-dessus");
    expect(markdown).toContain("Organigramme");
    expect(markdown).not.toContain("![");
  });

  it("retire une image sans adresse, sans pièce jointe et sans texte alternatif", () => {
    const markdown = noteContentToPortableMarkdown(
      note(
        paragraph(text("Début"), image({ alt: "" })),
        image({ alt: null }),
        paragraph(text("Fin")),
      ),
    );

    expect(markdown).toContain("Début");
    expect(markdown).toContain("Fin");
    expect(markdown).not.toContain("![");
    expect(markdown).not.toContain("()");
  });

  it("laisse intacte une image qui a déjà une adresse", () => {
    const markdown = noteContentToPortableMarkdown(
      note(paragraph(image({ alt: "Logo", src: "https://exemple.org/l.png" }))),
    );

    expect(markdown).toContain("![Logo](https://exemple.org/l.png");
  });

  // Mémo et synthèse arrivent toujours en JSON : un corps enregistré en
  // Markdown est converti à la lecture (`mapSessionRow`, `mapEnhancedNoteRow`).
  // Un contenu qui n'est pas un document reste exporté vide, comme avant.
  it("rend une chaîne vide pour un contenu qui n'est pas un document JSON", () => {
    expect(noteContentToPortableMarkdown("# Mémo\n\n- point")).toBe("");
    expect(noteContentToPortableMarkdown("![Schéma]()")).toBe("");
    expect(noteContentToPortableMarkdown("42")).toBe("");
    expect(noteContentToPortableMarkdown("null")).toBe("");
  });

  // Dans un build devtools, le message et la pile d'une Error partent dans
  // app.log, et le message d'une erreur de JSON.parse (V8) cite le début du
  // corps : le journal n'en garde que le nom.
  it("ne journalise que le nom de l'erreur d'un corps illisible", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(noteContentToPortableMarkdown("Rendez-vous confidentiel")).toBe("");

    expect(log).toHaveBeenCalledWith(
      "[session] failed to read a note body",
      "SyntaxError",
    );
    for (const call of log.mock.calls) {
      for (const argument of call) expect(typeof argument).toBe("string");
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("Rendez");
    log.mockRestore();
  });

  it("rend une chaîne vide, sans lever d'exception, pour un document trop profond", () => {
    const depth = 20_000;
    const content =
      '{"type":"doc","content":[' +
      '{"type":"blockquote","content":['.repeat(depth) +
      '{"type":"paragraph"}' +
      "]}".repeat(depth) +
      "]}";

    expect(noteContentToPortableMarkdown(content)).toBe("");
  });

  it("rend une chaîne vide pour un contenu absent", () => {
    expect(noteContentToPortableMarkdown(undefined)).toBe("");
    expect(noteContentToPortableMarkdown(null)).toBe("");
    expect(noteContentToPortableMarkdown("")).toBe("");
  });
});
