import { describe, expect, it } from "vitest";

import { json2md } from "@syntheo/editor/markdown";

import {
  expectValid,
  image,
  images,
  nextDoc,
  note,
  paragraph,
  PIXEL,
  plan,
  REFUSED,
  REFUSED_BY_NOTE,
} from "./session-correction-test-helpers";

// Correction de mot par le chat (issue 800) : la synthèse est relue en
// Markdown (json2md, sans identifiant d'image), corrigée, puis réécrite. Les
// images jointes de la note doivent survivre avec leur identifiant et leur
// largeur ; aucune image absente de la note ne doit entrer.

// Image jointe telle que la correction la réécrit.
function attached(attachmentId: string, editorWidth: number, alt = "") {
  return { alt, title: null, attachmentId, editorWidth };
}

// Image `data:` de la note telle que la correction la réécrit.
const WRITTEN_PIXEL = {
  src: PIXEL,
  alt: "",
  title: null,
  attachmentId: null,
  editorWidth: 80,
};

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

    expect(result.changes).toEqual([
      { enhancedNoteId: "note-1", title: "Synthèse", replacements: 2 },
    ]);
    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Point avec Jean Dupont."),
        image(attached("capture 1.png", 40)),
        paragraph("Suite avec Jean Dupont."),
        image(attached("capture 2.png", 70)),
      ],
    });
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
      {
        ...attached("local.png", 55, "Schéma"),
        sharedAttachmentId: "partage.png",
      },
    ]);
    expectValid(doc);
  });

  it("keeps the image when the corrected word is its alt text", () => {
    const source = note([
      paragraph("Le tableau Orbis."),
      image({ attachmentId: "orbis.png", alt: "Orbis", editorWidth: 60 }),
    ]);

    const doc = nextDoc(plan(source, "Orbis", "Orbys"));

    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Le tableau Orbys."),
        image(attached("orbis.png", 60, "Orbys")),
      ],
    });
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

    expect(plan(source, "AAAA", "BBBB")).toEqual({ changes: [], updates: [] });

    const doc = nextDoc(plan(source, "40", "45"));
    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Capture de 45 secondes."),
        image(attached("capture 40.png", 40)),
        image(WRITTEN_PIXEL),
      ],
    });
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

    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Avant Intrus après."),
        image(attached("capture 1.png", 40)),
      ],
    });
    expectValid(doc);
  });

  it("keeps an image placed in a list item valid for the note schema", () => {
    const list = (text: string, imageAttrs: Record<string, unknown>) => ({
      type: "bulletList",
      content: [
        { type: "listItem", content: [paragraph(text), image(imageAttrs)] },
      ],
    });
    const source = note([
      list("Revoir Helio.", {
        attachmentId: "liste.png",
        alt: "",
        editorWidth: 30,
      }),
    ]);

    const doc = nextDoc(plan(source, "Helio", "Hélio"));

    expect(doc).toEqual({
      type: "doc",
      content: [list("Revoir Hélio.", attached("liste.png", 30))],
    });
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
      expect(doc).toEqual({
        type: "doc",
        content: [
          paragraph(expected),
          image(attached("a.png", 30)),
          image(attached("b.png", 40)),
          image(attached("c.png", 50)),
        ],
      });
      expectValid(doc);
    }
  });

  it("keeps every block and image in place after a correction", () => {
    const source = note([
      paragraph("Avant Lumen."),
      image({ attachmentId: "a.png", alt: "", editorWidth: 30 }),
      paragraph("Après Lumen."),
      image({ src: PIXEL, alt: "" }),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Avant Lumière."),
        image(attached("a.png", 30)),
        paragraph("Après Lumière."),
        image(WRITTEN_PIXEL),
      ],
    });
  });

  it("counts the text and the alt text, never the address", () => {
    const source = note([
      paragraph("Orbis et Orbis."),
      image({ attachmentId: "Orbis.png", alt: "Orbis", editorWidth: 60 }),
    ]);

    const result = plan(source, "Orbis", "Orbys");

    expect(result.changes[0]?.replacements).toBe(3);
    expect(nextDoc(result)).toEqual({
      type: "doc",
      content: [
        paragraph("Orbys et Orbys."),
        image(attached("Orbis.png", 60, "Orbys")),
      ],
    });
  });

  it("does not turn masking off for a number of the image", () => {
    // « 40 » figure dans le nom du fichier et dans la largeur : un seul
    // remplacement, l'image garde sa largeur.
    const source = note([
      paragraph("Capture de 40 secondes."),
      image({ attachmentId: "capture 40.png", alt: "", editorWidth: 40 }),
    ]);

    const result = plan(source, "40", "4");

    expect(result.changes[0]?.replacements).toBe(1);
    expect(nextDoc(result)).toEqual({
      type: "doc",
      content: [
        paragraph("Capture de 4 secondes."),
        image(attached("capture 40.png", 40)),
      ],
    });
  });

  it.each([
    [
      "a remote image",
      "![Distante](https://exemple.invalid/p.png)",
      "Distante",
    ],
    ["a new data: image", "![Pixel](data:image/png;base64,QUJDRA==)", "Pixel"],
    ["a traversal path", "![Fuite](attachment://..%2F..%2Fx.png)", "Fuite"],
    [
      "an identifier already in the note",
      "![Copie](attachment://capture%201.png)",
      "Copie",
    ],
  ])("lets no image in from %s", (_, newText, alt) => {
    const source = note([
      paragraph("Avant ATTACH après."),
      image({ attachmentId: "capture 1.png", alt: "", editorWidth: 40 }),
      image({ src: PIXEL, alt: "" }),
    ]);

    const doc = nextDoc(plan(source, "ATTACH", newText));

    expect(json2md(doc as never).split("\n\n")[0]).toBe(`Avant ${alt} après.`);
    expect(images(doc)).toEqual([attached("capture 1.png", 40), WRITTEN_PIXEL]);
    expectValid(doc);
  });

  it("lets no new data: image in a note without image", () => {
    const source = note([paragraph("Avant ATTACH après.")]);

    const doc = nextDoc(
      plan(source, "ATTACH", "![Pixel](data:image/png;base64,QUJDRA==)"),
    );

    expect(json2md(doc as never).trim()).toBe("Avant Pixel après.");
    expect(images(doc)).toEqual([]);
  });

  // Repères de masquage dans la note ou dans la correction : la correction est
  // refusée, plutôt qu'une adresse ou un base64 écrits dans le texte.
  const RESERVED_RUN = "";

  it.each([
    [
      "a data: image",
      note([
        paragraph(`Code ${RESERVED_RUN} fin.`),
        image({ src: PIXEL, alt: "" }),
      ]),
      "fin",
    ],
    [
      "an attached image",
      note([
        paragraph(`Avant ${RESERVED_RUN} après.`),
        image({ attachmentId: "a.png", alt: "a", editorWidth: 40 }),
      ]),
      "après",
    ],
  ])(
    "refuses a note whose text holds reserved characters, with %s",
    (_, source, oldText) => {
      expect(plan(source, oldText, "suite")).toEqual(REFUSED_BY_NOTE);
    },
  );

  it.each([
    ["the old text", `Code ${RESERVED_RUN}`, "Code"],
    ["the new text", "fin", RESERVED_RUN],
  ])("refuses reserved characters in %s", (_, oldText, newText) => {
    const source = note([
      paragraph(`Code ${RESERVED_RUN} fin.`),
      image({ src: PIXEL, alt: "" }),
    ]);

    // La note porte aussi les repères : refus dû à la note.
    expect(plan(source, oldText, newText)).toEqual(REFUSED_BY_NOTE);
  });

  // Note sans repère, image jointe : les repères ne viennent que de la
  // correction. Refus de la correction, pas de la note : le modèle peut
  // réessayer avec un autre texte.
  it("refuses reserved characters of the new text only, not the note", () => {
    const source = note([
      paragraph("Avant fin."),
      image({ attachmentId: "a.png", alt: "a", editorWidth: 40 }),
    ]);

    expect(plan(source, "fin", RESERVED_RUN)).toEqual(REFUSED);
    // Ancien texte porteur des repères : absent de la note, introuvable.
    expect(plan(source, `fin${RESERVED_RUN}`, "suite")).toEqual({
      changes: [],
      updates: [],
    });
  });

  // Une correction qui casse la syntaxe d'une image de la note (crochet, saut
  // de ligne, bloc de code, « ! » retiré) écrirait son adresse ou son base64
  // dans le texte : elle est refusée (issue 800).
  const BREAKING: Array<[string, string, string]> = [
    ["a closing bracket in the alt text", "chat", "chat]x"],
    ["a blank line in the alt text", "chat", "chat\n\nz"],
    ["an opening bracket before the image", "chat", "[chat"],
    ["the removed exclamation mark", "!", ""],
    ["a code fence around the image", "Voir", "```\nVoir"],
  ];
  const IMAGE_KINDS: Array<[string, Record<string, unknown>]> = [
    ["attached", { attachmentId: "a.png", alt: "chat", editorWidth: 40 }],
    ["data:", { src: PIXEL, alt: "chat" }],
  ];

  it.each(
    BREAKING.flatMap(([label, oldText, newText]) =>
      IMAGE_KINDS.map(
        ([kind, attrs]) => [label, kind, oldText, newText, attrs] as const,
      ),
    ),
  )(
    "refuses a correction that breaks an image with %s (%s image)",
    (_, __, oldText, newText, attrs) => {
      const source = note([paragraph("Voir chat"), image(attrs)]);

      expect(plan(source, oldText, newText)).toEqual(REFUSED);
    },
  );
});
