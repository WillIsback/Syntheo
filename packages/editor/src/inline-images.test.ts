import { describe, expect, it } from "vitest";

import { json2md, type JSONContent, md2json } from "./markdown";
import { schema as noteSchema } from "./note/schema";

// Image écrite au fil du texte (issue 800) : le parseur Markdown la lit en
// ligne, alors que la note en fait un bloc. Un document écrit dans la note doit
// rester valide pour son schéma.

const ID = "capture 1.png";
const SRC = "attachment://capture%201.png";
const known = { stripRemoteImages: true, attachmentIds: new Set([ID]) };

function check(doc: JSONContent): void {
  expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
}

function types(nodes: JSONContent[] | undefined): Array<string | undefined> {
  return (nodes ?? []).map((node) => node.type);
}

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function image(doc: JSONContent): JSONContent {
  let found: JSONContent | null = null;
  const visit = (node: JSONContent) => {
    if (node.type === "image") found ??= node;
    node.content?.forEach(visit);
  };
  visit(doc);
  if (!found) throw new Error("expected an image");
  return found;
}

describe("md2json, image au fil du texte", () => {
  it("cuts a sentence around the image, without an empty paragraph", () => {
    const doc = md2json(`Voir ![Tableau](${SRC}) ci-dessous`, known);
    check(doc);
    expect(types(doc.content)).toEqual(["paragraph", "image", "paragraph"]);
    expect(doc.content?.[0]).toEqual(paragraph("Voir"));
    expect(doc.content?.[2]).toEqual(paragraph("ci-dessous"));
    expect(image(doc).attrs).toMatchObject({ attachmentId: ID });
  });

  it("separates a caption written right under the image", () => {
    const doc = md2json(`![Tableau](${SRC})\nLégende`, known);
    check(doc);
    expect(types(doc.content)).toEqual(["image", "paragraph"]);
    expect(doc.content?.[1]).toEqual(paragraph("Légende"));
  });

  it("keeps the image in the list item, after its text", () => {
    const doc = md2json(`- Point ![Tableau](${SRC})`, known);
    check(doc);
    const item = doc.content?.[0].content?.[0];
    expect(item?.type).toBe("listItem");
    expect(types(item?.content)).toEqual(["paragraph", "image"]);
    expect(item?.content?.[0]).toEqual(paragraph("Point"));
  });

  it("keeps an image alone in a list item after the paragraph the item needs", () => {
    for (const markdown of [
      `- ![Tableau](${SRC})`,
      `- [ ] ![Tableau](${SRC})`,
      `1. ![Tableau](${SRC})`,
    ]) {
      const doc = md2json(markdown, known);
      check(doc);
      const item = doc.content?.[0].content?.[0];
      expect(types(item?.content)).toEqual(["paragraph", "image"]);
      expect(item?.content?.[0].content).toBeUndefined();
    }
  });

  it("lifts the image inside a quote", () => {
    const doc = md2json(`> Voir ![Tableau](${SRC}) ci-dessous`, known);
    check(doc);
    const quote = doc.content?.[0];
    expect(quote?.type).toBe("blockquote");
    expect(types(quote?.content)).toEqual(["paragraph", "image", "paragraph"]);
  });

  it("lifts the image inside a table cell", () => {
    const doc = md2json(
      `| Avant | Après |\n| --- | --- |\n| ![Tableau](${SRC}) | texte |`,
      known,
    );
    check(doc);
    const cell = doc.content?.[0].content?.[1].content?.[0];
    expect(cell?.type).toBe("tableCell");
    expect(types(cell?.content)).toEqual(["image"]);
  });

  it("puts the image after a heading that held it", () => {
    const doc = md2json(`## Décisions ![Tableau](${SRC})`, known);
    check(doc);
    expect(types(doc.content)).toEqual(["heading", "image"]);
    expect(doc.content?.[0].content).toEqual([
      { type: "text", text: "Décisions" },
    ]);
  });

  it("drops the link mark of a lifted image", () => {
    const doc = md2json(`Voir [![Tableau](${SRC})](https://exemple.test)`, {
      stripRemoteImages: true,
      attachmentIds: new Set([ID]),
    });
    check(doc);
    expect(image(doc).marks).toBeUndefined();
  });

  // Image liée seule sur sa ligne (issue 800) : elle sort du paragraphe dès
  // la lecture, à la racine, où `doc` n'accepte aucune marque. Avec la marque
  // de lien, le document était refusé par le schéma de la note (Entrée dans
  // un paragraphe de premier niveau levait ensuite).
  it.each([
    ["a known attachment", `[![Tableau](${SRC})](https://exemple.test)`, known],
    [
      "a generated image without the filter",
      "[![Tableau](data:image/png;base64,AAAA)](https://exemple.test)",
      {},
    ],
    [
      "a known attachment between paragraphs",
      `Avant\n\n[![Tableau](${SRC})](https://exemple.test)\n\nAprès`,
      known,
    ],
  ])("drops the link mark of %s alone on its line", (_label, md, options) => {
    const doc = md2json(md, options);
    check(doc);
    expect(image(doc).marks).toBeUndefined();
    expect(JSON.stringify(doc)).not.toContain("exemple.test");
  });

  it.each([
    ["a quote", `> [![Tableau](${SRC})](https://exemple.test)`],
    ["a list item", `- Point [![Tableau](${SRC})](https://exemple.test)`],
    ["a sentence", `Voir [![Tableau](${SRC})](https://exemple.test) ici`],
  ])("drops the link mark of a linked image in %s", (_label, md) => {
    const doc = md2json(md, known);
    check(doc);
    expect(image(doc).marks).toBeUndefined();
    expect(image(doc).attrs).toMatchObject({ attachmentId: ID });
  });

  it("keeps unknown images as their alt text inside the sentence", () => {
    const doc = md2json(
      "Voir ![Distante](https://exemple.test/a.png) ci-dessous",
      known,
    );
    check(doc);
    // Garde : comportement d'avant, l'image refusée reste du texte en ligne.
    expect(types(doc.content)).toEqual(["paragraph"]);
    expect(JSON.stringify(doc)).toContain('"text":"Distante"');
    expect(JSON.stringify(doc)).not.toContain("exemple.test");
  });

  it("also lifts an image in a sentence without the generated-content filter", () => {
    const doc = md2json("- Point ![Plan](data:image/png;base64,AAAA) suite");
    check(doc);
    const item = doc.content?.[0].content?.[0];
    expect(types(item?.content)).toEqual(["paragraph", "image", "paragraph"]);
  });
});

describe("json2md, image de bloc dans un conteneur", () => {
  const img = {
    type: "image",
    attrs: { alt: "Tableau", src: SRC, editorWidth: 60 },
  };

  it("does not glue the next paragraph of a quote to the image", () => {
    const markdown = json2md({
      type: "doc",
      content: [
        {
          type: "blockquote",
          content: [paragraph("Voir"), img, paragraph("ci-dessous")],
        },
      ],
    });
    expect(markdown).not.toMatch(/\)ci-dessous/);
    const doc = md2json(markdown, known);
    check(doc);
    expect(types(doc.content?.[0].content)).toEqual([
      "paragraph",
      "image",
      "paragraph",
    ]);
  });

  it("writes a table whose cell holds a block image", () => {
    const markdown = json2md({
      type: "doc",
      content: [
        {
          type: "table",
          content: [
            {
              type: "tableRow",
              content: [{ type: "tableHeader", content: [paragraph("Avant")] }],
            },
            {
              type: "tableRow",
              content: [{ type: "tableCell", content: [img] }],
            },
          ],
        },
      ],
    });
    expect(markdown).toContain(SRC);
    check(md2json(markdown, known));
  });
});

describe("json2md, image seule dans un élément de liste", () => {
  // Aller-retour stable (issue 800) : l'image seule d'un élément de liste ou
  // de tâche reste dans son élément, et la case à cocher n'est pas perdue.
  // La relecture du Markdown écrit se fait sans filtre : json2md n'écrit pas
  // l'identifiant d'une pièce jointe, que le filtre réduirait à son texte.
  // Les deux sources échouaient avant le correctif (élément vide, image
  // sortie de la liste, « [ ] » littéral).
  const sources = ["data:image/png;base64,AAAA", SRC];
  const items = ["- ![a](X)", "- [ ] ![a](X)", "1. ![a](X)"];
  for (const src of sources) {
    for (const item of items) {
      const markdown = item.replace("X", src);
      it(`keeps ${JSON.stringify(markdown)} stable`, () => {
        const first = json2md(md2json(markdown, known));
        // L'élément s'écrit sur une ligne, image comprise.
        expect(first).toMatch(/^(?:- \[ \] |- |1\. )!\[a\]\(/);
        // Une pièce jointe s'écrit sans adresse (`![a]( "titre")`), que
        // CommonMark relit déjà autrement hors liste : l'égalité du texte ne
        // vaut que pour une image `data:`.
        if (src.startsWith("data:")) {
          expect(json2md(md2json(first))).toBe(first);
        }
        const doc = md2json(first);
        check(doc);
        expect(types(doc.content)).toEqual([
          item.startsWith("- [ ]")
            ? "taskList"
            : item.startsWith("1.")
              ? "orderedList"
              : "bulletList",
        ]);
        expect(first).not.toContain("\\[");
        expect(image(doc).attrs?.alt).toBe("a");
      });
    }
  }
});

describe("md2json, adresses data: admises", () => {
  // Application d'une proposition (issue 800) : une image data: n'est gardée
  // que si son adresse est admise ; sinon son texte alternatif reste à sa
  // place dans la phrase. Sans l'option, comportement inchangé.
  const PIXEL = "data:image/png;base64,AAAA";
  const OTHER = "data:image/png;base64,BBBB";

  it("keeps only the admitted data images", () => {
    const doc = md2json(`![Plan](${PIXEL})\n\nVoir ![Autre](${OTHER}) ici`, {
      stripRemoteImages: true,
      dataImageSrcs: new Set([PIXEL]),
    });
    check(doc);
    expect(image(doc).attrs?.src).toBe(PIXEL);
    expect(JSON.stringify(doc)).not.toContain(OTHER);
    expect(types(doc.content)).toEqual(["image", "paragraph"]);
  });

  it("keeps every data image without the option", () => {
    const doc = md2json(`Voir ![Autre](${OTHER}) ici`, {
      stripRemoteImages: true,
    });
    expect(image(doc).attrs?.src).toBe(OTHER);
  });
});
