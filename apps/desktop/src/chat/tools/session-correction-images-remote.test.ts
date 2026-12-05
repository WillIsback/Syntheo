import { describe, expect, it } from "vitest";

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

// Correction d'une synthèse qui porte une image sans identifiant de pièce
// jointe (issue 800) : image distante collée en HTML, ou image `data:` qu'un
// corps hérité relu garde. Comme avant la garde, la correction s'applique et
// cette image est réduite à son texte alternatif ; la garde ne refuse plus
// toute correction pour elle. Elle refuse toujours la perte d'une image
// jointe. Second volet : le décompte des adresses d'image dans le texte.

const ATTACHED = { attachmentId: "a.png", alt: "a", editorWidth: 40 };
const REMOTE = { src: "https://exemple.test/a.png", alt: "schéma" };
const SVG = {
  src: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
  alt: "dessin",
};

function text(doc: unknown): string {
  return JSON.stringify(doc);
}

describe("correctSummaryBody with an image that has no attachment id", () => {
  it("corrects next to an attached image and reduces the remote one to its alt", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image(REMOTE),
      image(ATTACHED),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
    expect(text(doc)).toContain("Lumière");
    expect(text(doc)).toContain("schéma");
    expect(text(doc)).not.toContain("exemple.test");
    expectValid(doc);
  });

  it.each([
    ["a remote image", REMOTE, "exemple.test"],
    ["a data:image/svg+xml image", SVG, "svg+xml"],
  ])("corrects a summary whose only image is %s", (_, attrs, address) => {
    const source = note([paragraph("Avec Lumen."), image(attrs)]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc)).toEqual([]);
    expect(text(doc)).toContain("Lumière");
    expect(text(doc)).toContain(attrs.alt);
    expect(text(doc)).not.toContain(address);
    expectValid(doc);
  });

  it("keeps an admitted data: image of the note", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image(REMOTE),
      image({ src: PIXEL, alt: "" }),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc).map((attrs) => attrs.src)).toEqual([PIXEL]);
  });

  it("corrects a note whose dropped image alt names an image address", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image({ ...REMOTE, alt: "copie de attachment://a.png" }),
      image(ATTACHED),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
    expect(text(doc)).toContain("copie de attachment://a.png");
  });

  // Une image distante ne prend jamais la place d'une image jointe de même
  // texte alternatif (vide le plus souvent : <img> collée sans alt, image
  // jointe) : l'image jointe garde sa position, après le texte qui la
  // précède, et sa largeur.
  it.each(["", "schéma"])(
    "keeps an attached image in place after a remote image of the same alt (%j)",
    (alt) => {
      const attached = { ...ATTACHED, alt };
      const source = note([
        paragraph("Avec Lumen."),
        image({ ...REMOTE, alt, editorWidth: 80 }),
        paragraph("Milieu."),
        image(attached),
      ]);

      const doc = nextDoc(plan(source, "Lumen", "Lumière")) as {
        content: Array<{ type: string; attrs?: Record<string, unknown> }>;
      };

      expect(images(doc)).toEqual([{ ...attached, title: null }]);
      const middle = doc.content.findIndex((node) =>
        text(node).includes("Milieu."),
      );
      const attachedAt = doc.content.findIndex((node) => node.type === "image");
      expect(middle).toBeGreaterThanOrEqual(0);
      expect(attachedAt).toBeGreaterThan(middle);
      expect(text(doc)).not.toContain("exemple.test");
    },
  );

  // Une correction qui fait entrer l'image jointe dans un commentaire HTML
  // libère son identifiant au Markdown final : l'image distante de même texte
  // alternatif ne le prend pas, et la perte de l'image jointe est refusée.
  it("refuses when a remote image could take a hidden attached image", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image({ ...REMOTE, alt: "a" }),
      paragraph("Une fin."),
      image(ATTACHED),
    ]);

    expect(plan(source, "Une fin.", "Une <!-- fin.")).toEqual(REFUSED);
  });

  // Image collée en HTML hors Syntheo, sans identifiant mais d'adresse
  // `attachment://<id>`. Identifiant inconnu : elle n'est jamais rapprochée de
  // l'image jointe de même texte alternatif, qui garde sa position, sa largeur
  // et son identifiant ; elle est réduite à son texte alternatif.
  it("never matches an id-less image addressed by an unknown attachment id", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image({ src: "attachment://z.png", alt: "a", editorWidth: 80 }),
      paragraph("Milieu."),
      image(ATTACHED),
    ]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière")) as {
      content: Array<{ type: string }>;
    };

    expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
    const middle = doc.content.findIndex((node) =>
      text(node).includes("Milieu."),
    );
    expect(middle).toBeGreaterThanOrEqual(0);
    expect(doc.content.findIndex((node) => node.type === "image")).toBe(
      middle + 1,
    );
    expect(text(doc)).not.toContain("z.png");
  });

  // Identifiant connu : elle n'est pas tenue pour explicite (l'image jointe
  // serait réduite à son texte alternatif et remplacée plus haut par elle).
  // Rien ne la distingue alors de l'image jointe désignée : la note est
  // classée « unsupported », rien n'est écrit.
  it("refuses a note whose id-less image names a known attachment id", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image({ src: "attachment://a.png", alt: "x", editorWidth: 80 }),
      paragraph("Milieu."),
      image(ATTACHED),
    ]);

    expect(plan(source, "Lumen", "Lumière")).toEqual(REFUSED_BY_NOTE);
  });

  it("still refuses a correction that loses an attached image", () => {
    const source = note([
      paragraph("Avec Lumen."),
      image(REMOTE),
      paragraph("Une fin."),
      image(ATTACHED),
    ]);
    expect(source.markdown).toContain("fin.\n\n![a]");

    // Image jointe prise dans un bloc de code (indentation, qui laisse son
    // adresse dans le code) ou dans un commentaire HTML (réduite à son texte
    // alternatif, sans adresse) : perdue dans les deux cas.
    expect(plan(source, "fin.\n\n![a]", "fin.\n\n    ![a]")).toEqual(REFUSED);
    expect(plan(source, "Une fin.", "Une <!-- fin.")).toEqual(REFUSED);
  });
});

describe("correctSummaryBody image address count", () => {
  it.each(["attachment://a.png", "ATTACHMENT://A.PNG", "DATA:IMAGE/png"])(
    "refuses an image address written as plain text (%s)",
    (address) => {
      const source = note([paragraph("Un deux trois."), image(ATTACHED)]);

      expect(plan(source, "deux", `voir ${address}`)).toEqual(REFUSED);
    },
  );

  it.each([
    ["its text", paragraph("Lien attachment://x.png et data:image/png.")],
    [
      "a code block",
      {
        type: "codeBlock",
        content: [{ type: "text", text: "attachment://x.png" }],
      },
    ],
    [
      "a link",
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: "ici",
            marks: [{ type: "link", attrs: { href: "data:image/png,x" } }],
          },
        ],
      },
    ],
  ])(
    "corrects elsewhere in a note whose %s already holds an address",
    (_, node) => {
      const source = note([node, paragraph("Avec Lumen."), image(ATTACHED)]);

      const doc = nextDoc(plan(source, "Lumen", "Lumière"));

      expect(text(doc)).toContain("Lumière");
      expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
    },
  );
});
