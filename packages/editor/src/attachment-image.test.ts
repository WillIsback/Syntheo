import { describe, expect, it } from "vitest";

import cases from "./attachment-image-cases.json";
import blockCases from "./block-image-markdown-cases.json";
import {
  attachmentIdFromImageSrc,
  attachmentImageSrc,
  type JSONContent,
  md2json,
} from "./markdown";

function images(doc: JSONContent): JSONContent[] {
  const found: JSONContent[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "image") found.push(node);
    for (const child of node.content ?? []) walk(child);
  };
  walk(doc);
  return found;
}

// Table commune à l'encodeur TypeScript et à l'encodeur local de
// `crates/agent-access` (`attachment_image_src`, issue 800) : une divergence
// casserait le retour des noms accentués.
describe("attachmentImageSrc", () => {
  it.each(cases)("$name", ({ id, encoded }) => {
    expect(attachmentImageSrc(id)).toBe(encoded);
    expect(attachmentIdFromImageSrc(encoded)).toBe(id);
  });

  it("refuse une adresse qui n'est pas attachment:// ou mal encodée", () => {
    expect(attachmentIdFromImageSrc("Attachment://a.png")).toBeNull();
    expect(attachmentIdFromImageSrc("https://exemple.test/a.png")).toBeNull();
    expect(attachmentIdFromImageSrc("attachment://")).toBeNull();
    expect(attachmentIdFromImageSrc("attachment://%E0%A4%A")).toBeNull();
    expect(attachmentIdFromImageSrc(undefined)).toBeNull();
  });
});

// Issue 800 : une proposition appliquée garde les images jointes que la
// session connaît, désignées par `attachment://<id>`.
describe("md2json attachmentIds", () => {
  it.each(cases)("aller-retour Markdown puis nœud : $name", (testCase) => {
    const { id } = testCase;
    const md = `Avant\n\n![Tableau](${attachmentImageSrc(id)} "char-editor-width=60")\n\nAprès`;
    const doc = md2json(md, {
      stripRemoteImages: true,
      attachmentIds: new Set([id]),
    });
    // « / » et « \ » : le codec les décode, mais md2json refuse un tel
    // identifiant même connu (il sortirait du dossier attachments/).
    if ("refusedByMd2json" in testCase && testCase.refusedByMd2json) {
      expect(images(doc)).toEqual([]);
      expect(JSON.stringify(doc)).toContain('"text":"Tableau"');
      return;
    }
    expect(images(doc)).toEqual([
      {
        type: "image",
        attrs: {
          alt: "Tableau",
          title: null,
          attachmentId: id,
          editorWidth: 60,
        },
      },
    ]);
    expect(doc.content?.[1]?.type).toBe("image");
  });

  it("garde une image en ligne, dans une liste, sans adresse", () => {
    const doc = md2json(
      `- Voir ${"![schéma](attachment://sch%C3%A9ma%20%28v2%29.png)"} ici`,
      { stripRemoteImages: true, attachmentIds: new Set(["schéma (v2).png"]) },
    );
    const [image] = images(doc);
    expect(image.attrs).toEqual({
      alt: "schéma",
      title: null,
      attachmentId: "schéma (v2).png",
      editorWidth: 80,
    });
    expect(JSON.stringify(doc)).not.toContain("attachment://");
  });

  it("réduit à son texte alternatif une image d'identifiant inconnu", () => {
    const doc = md2json("![Tableau](attachment://autre.png)", {
      stripRemoteImages: true,
      attachmentIds: new Set(["capture 1.png"]),
    });
    expect(images(doc)).toEqual([]);
    expect(JSON.stringify(doc)).toContain('"text":"Tableau"');
    expect(JSON.stringify(doc)).not.toContain("attachment://");
  });

  it("n'accepte jamais un identifiant décodé qui sort du dossier", () => {
    for (const ids of [
      ["../../secret.png", "secret.png", "..%2F..%2Fsecret.png"],
      ["a\\b.png"],
      [".."],
    ]) {
      for (const src of [
        "attachment://..%2F..%2Fsecret.png",
        "attachment://a%5Cb.png",
        "attachment://..",
      ]) {
        const doc = md2json(`![x](${src})`, {
          stripRemoteImages: true,
          attachmentIds: new Set(ids),
        });
        expect(images(doc)).toEqual([]);
      }
    }
  });

  it("ne garde pas une adresse distante ou locale même si son nom est connu", () => {
    const doc = md2json(
      "![a](https://exemple.test/capture%201.png) ![b](Attachment://capture%201.png)",
      { stripRemoteImages: true, attachmentIds: new Set(["capture 1.png"]) },
    );
    expect(images(doc)).toEqual([]);
    expect(JSON.stringify(doc)).not.toContain("exemple.test");
  });

  it("garde aussi les images data: et les identifiants UUID, comme avant", () => {
    const uuid = "0b9f2c1e-4d3a-4b5c-8d7e-1f2a3b4c5d6e";
    const md =
      "![a](data:image/png;base64,AAAA)\n\n![b](attachment://capture%201.png)";
    const doc = md2json(md, {
      stripRemoteImages: true,
      attachmentIds: new Set(["capture 1.png"]),
    });
    expect(images(doc).map((node) => node.attrs?.alt)).toEqual(["a", "b"]);
    expect(
      md2json(`[f.pdf](attachment://${uuid})`, {
        stripRemoteImages: true,
        attachmentIds: new Set(),
      }).content?.[0]?.attrs?.attachmentId,
    ).toBe(uuid);
  });

  it("sans liste ou sans retrait des images, rien ne change", () => {
    const md = "Texte ![Tableau](attachment://capture%201.png) fin";
    expect(md2json(md, { stripRemoteImages: true })).toEqual(
      md2json(md, { stripRemoteImages: true, attachmentIds: undefined }),
    );
    expect(images(md2json(md, { stripRemoteImages: true }))).toEqual([]);
    const ids = new Set(["capture 1.png"]);
    expect(md2json(md, { attachmentIds: ids })).toEqual(md2json(md));
    expect(images(md2json(md))[0]?.attrs?.src).toBe(
      "attachment://capture%201.png",
    );
  });
});

// Forme relue, en ignorant le texte : « type(enfants) », une image notée
// « image:<attachmentId> ».
function outline(node: JSONContent): string {
  const label =
    node.type === "image" ? `image:${node.attrs?.attachmentId}` : node.type;
  const children = (node.content ?? [])
    .filter((child) => child.type !== "text" && child.type !== "hardBreak")
    .map(outline);
  return children.length > 0 ? `${label}(${children.join(", ")})` : `${label}`;
}

// Issue 800 : le Markdown des agents (Rust, `body_to_markdown`) écrit l'image
// de niveau bloc seule sur sa ligne. `md2json` relit une image enfant direct du
// document en image de niveau document ; dans un élément de liste ou une
// citation, en image bloc sœur du paragraphe (liftInlineImageNodes). Une image
// déposée dans une puce vide s'écrit sur la ligne de la puce, comme json2md,
// et se relit en paragraphe vide puis image. `tree` fixe la forme relue
// entière. Le test Rust lit la même table
// (`block_images_match_the_shared_case_table`).
describe("image de niveau bloc écrite par le Rust", () => {
  it.each(blockCases)("$name", ({ markdown, blocks, images: ids, tree }) => {
    const doc = md2json(markdown, {
      stripRemoteImages: true,
      attachmentIds: new Set(ids),
    });
    expect(
      (doc.content ?? []).map((node) =>
        node.type === "image" ? `image:${node.attrs?.attachmentId}` : node.type,
      ),
    ).toEqual(blocks);
    expect((doc.content ?? []).map(outline).join(", ")).toBe(tree);
    expect(images(doc).map((node) => node.attrs?.attachmentId)).toEqual(ids);
    expect(JSON.stringify(doc)).not.toContain("attachment://");
  });
});
