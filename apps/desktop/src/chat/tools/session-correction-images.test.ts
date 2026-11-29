import { describe, expect, it } from "vitest";

import { json2md, type JSONContent } from "@syntheo/editor/markdown";
import { schema as noteSchema } from "@syntheo/editor/note";

import { planSummaryCorrections } from "./session-correction-plan";

// Correction de mot par le chat (issue 800) : la synthèse est relue en
// Markdown (json2md, sans identifiant d'image), corrigée, puis réécrite. Les
// images jointes de la note doivent survivre avec leur identifiant et leur
// largeur ; aucune image absente de la note ne doit entrer.

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";

function note(content: JSONContent[]) {
  const doc = { type: "doc", content };
  return {
    id: "note-1",
    title: "Synthèse",
    markdown: json2md(doc),
    content: JSON.stringify(doc),
    contentFormat: "prosemirror_json",
    templateId: "",
    position: 0,
  };
}

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function image(attrs: Record<string, unknown>) {
  return { type: "image", attrs };
}

function plan(source: ReturnType<typeof note>, oldText: string, newText = "") {
  return planSummaryCorrections({ notes: [source], oldText, newText });
}

function nextDoc(result: ReturnType<typeof plan>) {
  const content = result.updates[0]?.nextContent;
  expect(content).toBeDefined();
  return JSON.parse(content ?? "{}") as Record<string, unknown>;
}

function images(doc: unknown): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as {
      type?: string;
      attrs?: Record<string, unknown>;
      content?: unknown[];
    };
    if (node.type === "image") found.push(node.attrs ?? {});
    node.content?.forEach(visit);
  };
  visit(doc);
  return found;
}

function expectValid(doc: unknown) {
  expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
}

describe("planSummaryCorrections and attached images", () => {
  it("keeps attached images with their identifier and width", () => {
    const source = note([
      paragraph("Point avec Jean Dupond."),
      image({ attachmentId: "capture 1.png", alt: "", editorWidth: 40 }),
      paragraph("Suite avec Jean Dupond."),
      image({ attachmentId: "capture 2.png", alt: "", editorWidth: 70 }),
    ]);

    const result = plan(source, "Dupond", "Dupont");
    const doc = nextDoc(result);

    expect(result.changes[0]?.replacements).toBe(2);
    expect(json2md(doc as never)).toContain("Jean Dupont");
    expect(images(doc)).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 40,
      }),
      expect.objectContaining({
        attachmentId: "capture 2.png",
        editorWidth: 70,
      }),
    ]);
    expectValid(doc);
  });

  it("keeps a shared attachment as shared", () => {
    const source = note([
      paragraph("Budget de Lumen."),
      image({
        sharedAttachmentId: "partage.png",
        attachmentId: "local.png",
        alt: "Schéma",
        editorWidth: 55,
      }),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc)).toEqual([
      expect.objectContaining({
        sharedAttachmentId: "partage.png",
        attachmentId: "local.png",
        editorWidth: 55,
      }),
    ]);
    expectValid(doc);
  });

  it("keeps the image when the corrected word is its alt text", () => {
    const source = note([
      paragraph("Le tableau Orbis."),
      image({ attachmentId: "orbis.png", alt: "Orbis", editorWidth: 60 }),
    ]);

    const doc = nextDoc(plan(source, "Orbis", "Orbys"));

    expect(images(doc)).toEqual([
      expect.objectContaining({
        attachmentId: "orbis.png",
        alt: "Orbys",
        editorWidth: 60,
      }),
    ]);
    expectValid(doc);
  });

  it("never rewrites an image address or its width", () => {
    // Le mot corrigé figure dans le nom du fichier, dans la largeur et dans
    // une adresse data: : seul le texte de la note change.
    const source = note([
      paragraph("Capture de 40 secondes."),
      image({ attachmentId: "capture 40.png", alt: "", editorWidth: 40 }),
      image({ src: PIXEL, alt: "" }),
    ]);

    const result = plan(source, "AAAA", "BBBB");
    expect(result.updates).toEqual([]);

    const doc = nextDoc(plan(source, "40", "45"));
    expect(json2md(doc as never)).toContain("Capture de 45 secondes.");
    expect(images(doc)).toEqual([
      expect.objectContaining({
        attachmentId: "capture 40.png",
        editorWidth: 40,
      }),
      expect.objectContaining({ src: PIXEL }),
    ]);
    expectValid(doc);
  });

  it("lets no image in that the note did not have", () => {
    const source = note([
      paragraph("Avant ATTACH après."),
      image({ attachmentId: "capture 1.png", alt: "", editorWidth: 40 }),
    ]);

    const doc = nextDoc(
      plan(source, "ATTACH", "![Intrus](attachment://autre.png)"),
    );

    expect(images(doc)).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
    expectValid(doc);
  });

  it("keeps an image placed in a list item valid for the note schema", () => {
    const source = note([
      {
        type: "bulletList",
        content: [
          {
            type: "listItem",
            content: [
              paragraph("Revoir Helio."),
              image({ attachmentId: "liste.png", alt: "", editorWidth: 30 }),
            ],
          },
        ],
      },
    ]);

    const doc = nextDoc(plan(source, "Helio", "Hélio"));

    expect(images(doc)).toEqual([
      expect.objectContaining({ attachmentId: "liste.png", editorWidth: 30 }),
    ]);
    expectValid(doc);
  });
  it("corrects a digit without touching the image placeholders", () => {
    // Le masquage numérotait les images en chiffres ASCII : corriger « 0 »,
    // « 1 » ou « 2 » réécrivait les repères, perdait ou échangeait des images
    // et laissait des caractères d'usage privé dans la note.
    const source = note([
      paragraph("Étapes 0, 1 et 2."),
      image({ attachmentId: "a.png", alt: "", editorWidth: 30 }),
      image({ attachmentId: "b.png", alt: "", editorWidth: 40 }),
      image({ attachmentId: "c.png", alt: "", editorWidth: 50 }),
    ]);
    const cases: Array<[string, string, string]> = [
      ["0", "1", "Étapes 1, 1 et 2."],
      ["1", "un", "Étapes 0, un et 2."],
      ["2", "deux", "Étapes 0, 1 et deux."],
      ["2", "7", "Étapes 0, 1 et 7."],
    ];
    for (const [oldText, newText, expected] of cases) {
      const result = plan(source, oldText, newText);
      const doc = nextDoc(result);
      expect(result.changes[0]?.replacements).toBe(1);
      expect(json2md(doc as never)).toContain(expected);
      expect(JSON.stringify(doc)).not.toMatch(/[\uE000-\uE0FF]/u);
      expect(images(doc)).toEqual([
        expect.objectContaining({ attachmentId: "a.png", editorWidth: 30 }),
        expect.objectContaining({ attachmentId: "b.png", editorWidth: 40 }),
        expect.objectContaining({ attachmentId: "c.png", editorWidth: 50 }),
      ]);
      expectValid(doc);
    }
  });
});
