import { describe, expect, it } from "vitest";

import {
  expectValid,
  image,
  images,
  legacyNote,
  nextDoc,
  note,
  paragraph,
  PIXEL,
  plan,
  REFUSED,
  REFUSED_BY_NOTE,
} from "./session-correction-test-helpers";

// Garde finale de la correction d'une synthèse avec images (issue 800) : le
// document écrit porte exactement les images de la note (identifiant ou
// adresse, ordre, nombre), et aucune adresse d'image n'entre dans son texte
// ou son code. Sinon la correction est refusée, rien n'est écrit, et le refus
// se distingue d'un texte introuvable.

const ATTACHED = { attachmentId: "a.png", alt: "a", editorWidth: 40 };

describe("correctSummaryBody final guard", () => {
  it.each([
    ["four spaces", "    "],
    ["a tab", "\t"],
  ])("refuses an image indented by %s into a code block", (_, indent) => {
    const source = note([paragraph("Une fin."), image(ATTACHED)]);
    expect(source.markdown).toContain("fin.\n\n![a]");

    expect(plan(source, "fin.\n\n![a]", `fin.\n\n${indent}![a]`)).toEqual(
      REFUSED,
    );
  });

  it("refuses a closing fence indented by four spaces", () => {
    const source = note([paragraph("Voir chat"), image(ATTACHED)]);

    expect(plan(source, "Voir", "```\nx\n    ```\nVoir")).toEqual(REFUSED);
  });

  it.each(["```", "~~~"])(
    "refuses a list item turned into a %s fence",
    (fence) => {
      const source = note([
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [paragraph("Revoir Helio."), image(ATTACHED)],
            },
          ],
        },
      ]);

      expect(plan(source, "Revoir Helio.", fence)).toEqual(REFUSED);
    },
  );

  const COPIES: Array<[string, string]> = [
    ["an image in the alt text", "![![in](ADDRESS)](x)"],
    ["a title in parentheses", "![x](ADDRESS (t))"],
    ["brackets on three levels", "![x [y [z]]](ADDRESS)"],
  ];
  const ADDRESSES: Array<[string, string]> = [
    ["attached", "attachment://a.png"],
    ["data:", PIXEL],
  ];

  it.each(
    COPIES.flatMap(([label, form]) =>
      ADDRESSES.map(
        ([kind, address]) =>
          [label, kind, form.replace("ADDRESS", address)] as const,
      ),
    ),
  )("lets no copy of a note image in with %s (%s)", (_, __, newText) => {
    const source = note([
      paragraph("Avant ATTACH après."),
      image(ATTACHED),
      image({ src: PIXEL, alt: "" }),
    ]);

    const result = plan(source, "ATTACH", newText);

    expect(result).toEqual(REFUSED);
  });

  it.each(ADDRESSES)(
    "lets no copy of a note image address in as a link (%s)",
    (_, address) => {
      const source = note([
        paragraph("Un deux trois."),
        image(ATTACHED),
        image({ src: PIXEL, alt: "" }),
      ]);

      expect(plan(source, "deux", `[x](${address})`)).toEqual(REFUSED);
    },
  );

  it("still writes a plain web link", () => {
    const source = note([paragraph("Un deux trois."), image(ATTACHED)]);

    const doc = nextDoc(plan(source, "deux", "[x](https://exemple.org)"));

    expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
    expectValid(doc);
  });

  it("refuses a note whose text opens an HTML comment before its images", () => {
    const source = note([
      paragraph("Code <!-- fin"),
      image(ATTACHED),
      paragraph("Avec Lumen."),
    ]);

    expect(plan(source, "Lumen", "Lumière")).toEqual(REFUSED_BY_NOTE);
  });

  it("tells a missing text apart from a refusal", () => {
    const source = note([paragraph("Avec Lumen."), image(ATTACHED)]);

    expect(plan(source, "Orbis", "Orbys")).toEqual({
      changes: [],
      updates: [],
    });
  });

  it("corrects a note holding a private use glyph outside the markers", () => {
    const source = note([
      paragraph("Branche  main avec Lumen."),
      image(ATTACHED),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Branche  main avec Lumière."),
        image({ ...ATTACHED, title: null }),
      ],
    });
    expectValid(doc);
  });
});

describe("correctSummaryBody on a legacy Markdown summary", () => {
  it("keeps a data: image already in the summary", () => {
    const source = legacyNote(`Avant Lumen.\n\n![Graphique](${PIXEL})`);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Avant Lumière."),
        image({
          src: PIXEL,
          alt: "Graphique",
          title: null,
          attachmentId: null,
          editorWidth: 80,
        }),
      ],
    });
  });

  it("lets no new data: image in", () => {
    const source = legacyNote("Avant ATTACH après.");

    const doc = nextDoc(plan(source, "ATTACH", `![Pixel](${PIXEL})`));

    expect(doc).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Avant " },
            { type: "text", text: "Pixel" },
            { type: "text", text: " après." },
          ],
        },
      ],
    });
  });

  // Deux images jointes de même texte alternatif, l'une sans largeur (json2md
  // écrit la largeur par défaut, 80), l'autre à 80 : la règle de largeur ne
  // les rapproche pas à l'envers, la correction passe dans l'ordre.
  it("corrects two attached images of the same alt, one without width", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image({ attachmentId: "a.png", alt: "a" }),
      image({ attachmentId: "b.png", alt: "a", editorWidth: 80 }),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc).map((attrs) => attrs.attachmentId)).toEqual([
      "a.png",
      "b.png",
    ]);
    expectValid(doc);
  });

  it("lets no copy of its data: image in", () => {
    const source = legacyNote(`Avant ATTACH.\n\n![Graphique](${PIXEL})`);

    expect(plan(source, "ATTACH", `![Copie](${PIXEL})`)).toEqual(REFUSED);
  });
});
