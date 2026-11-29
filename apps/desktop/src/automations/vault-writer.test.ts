import { beforeEach, describe, expect, it, vi } from "vitest";

import { json2md, type JSONContent, md2json } from "@syntheo/editor/markdown";
import { schema as noteSchema } from "@syntheo/editor/note";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  loadSnapshot: vi.fn(),
  updateSession: vi.fn(),
  createSession: vi.fn(),
}));

vi.mock("~/db", () => ({ liveQueryClient: { execute: mocks.execute } }));
vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSnapshot,
}));
vi.mock("~/session/folder-catalog", () => ({ createNamedFolder: vi.fn() }));
vi.mock("~/session/queries/creation", () => ({
  createSession: mocks.createSession,
}));
vi.mock("~/session/queries/folders", () => ({
  loadFolderPaths: vi.fn(async () => []),
}));
vi.mock("~/session/queries/sessions", () => ({
  updateSession: mocks.updateSession,
}));

import { writeVaultNote } from "./vault-writer";

// Ajout à une note existante du coffre (issue 800) : la note existante garde
// ses images jointes, avec identifiant et largeur ; seul le contenu ajouté
// passe par le filtre des images générées (issue 642).

function existingNote(content: JSONContent[], format = "prosemirror_json") {
  const doc = { type: "doc", content };
  const body = format === "markdown" ? json2md(doc) : JSON.stringify(doc);
  mocks.loadSnapshot.mockResolvedValue({
    rawContent: body,
    rawContentFormat: format,
    rawMarkdown: format === "markdown" ? body : json2md(doc),
  });
}

function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

async function append(content: string) {
  await writeVaultNote({
    folder: "",
    title: "Journal Lumen",
    content,
    mode: "append",
  });
  const patch = mocks.updateSession.mock.calls[0]?.[1] as { raw_md: string };
  expect(mocks.updateSession).toHaveBeenCalledWith("note-1", expect.anything());
  const doc = JSON.parse(patch.raw_md) as Record<string, unknown>;
  expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
  return doc;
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

describe("writeVaultNote append", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue([{ id: "note-1" }]);
  });

  it("keeps the attached images of the existing note", async () => {
    existingNote([
      paragraph("Lundi"),
      {
        type: "image",
        attrs: { attachmentId: "capture 1.png", alt: "", editorWidth: 40 },
      },
      {
        type: "image",
        attrs: {
          sharedAttachmentId: "partage.png",
          attachmentId: "local.png",
          alt: "Schéma",
          editorWidth: 70,
        },
      },
    ]);

    const doc = await append("Mardi");

    expect(json2md(doc as never)).toContain("Mardi");
    expect(images(doc)).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 40,
      }),
      expect.objectContaining({
        sharedAttachmentId: "partage.png",
        attachmentId: "local.png",
        editorWidth: 70,
      }),
    ]);
  });

  // Image imbriquée (élément de liste, cellule de tableau) : la note passe
  // aussi par le chemin des blocs, sans quoi la fusion en Markdown réduirait
  // son image jointe.
  it.each([
    [
      "a list item",
      (node: JSONContent) => ({
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph("Lundi"), node] }],
      }),
    ],
    [
      "a table cell",
      (node: JSONContent) => ({
        type: "table",
        content: [
          {
            type: "tableRow",
            content: [
              { type: "tableCell", content: [paragraph("Lundi"), node] },
            ],
          },
        ],
      }),
    ],
  ])("keeps an attached image nested in %s", async (_, wrap) => {
    existingNote([
      wrap({
        type: "image",
        attrs: { attachmentId: "capture.png", alt: "", editorWidth: 40 },
      }),
    ]);

    const doc = await append("Mardi");

    expect(json2md(doc as never)).toContain("Mardi");
    expect(images(doc)).toEqual([
      expect.objectContaining({ attachmentId: "capture.png", editorWidth: 40 }),
    ]);
  });

  it("still filters images of the added content only", async () => {
    existingNote([
      paragraph("Lundi"),
      {
        type: "image",
        attrs: { src: "https://exemple.test/avant.png", alt: "Avant" },
      },
    ]);

    const doc = await append(
      "Mardi ![Distante](https://exemple.test/a.png) ![Jointe](attachment://capture%201.png)",
    );

    expect(images(doc)).toEqual([
      expect.objectContaining({ src: "https://exemple.test/avant.png" }),
    ]);
    expect(json2md(doc as never)).toContain("Mardi Distante Jointe");
  });

  it("writes the added content alone after an empty note", async () => {
    existingNote([{ type: "paragraph" }]);

    const doc = await append("Mardi");

    expect(doc).toEqual({ type: "doc", content: [paragraph("Mardi")] });
  });

  it("merges a legacy Markdown note as before", async () => {
    existingNote([paragraph("Lundi")], "markdown");

    const doc = await append("Mardi");

    expect(json2md(doc as never).trim()).toBe("Lundi\n\nMardi");
  });

  // Note sans image : chemin du lot, fusion en Markdown puis md2json. Accoler
  // les blocs coupait une liste en deux et gardait un paragraphe vide au
  // milieu (issue 800).
  it.each([
    ["orderedList", "1. c"],
    ["bulletList", "- c"],
    ["taskList", "- [ ] c"],
  ])("continues a %s of a note without image", async (type, added) => {
    const item = (text: string) =>
      type === "taskList"
        ? {
            type: "taskItem",
            attrs: { checked: false },
            content: [paragraph(text)],
          }
        : { type: "listItem", content: [paragraph(text)] };
    const existing = [{ type, content: [item("a"), item("b")] }];
    existingNote(existing);

    const doc = (await append(added)) as { content: JSONContent[] };

    expect(doc).toEqual(
      md2json(
        [json2md({ type: "doc", content: existing }).trim(), added].join(
          "\n\n",
        ),
      ),
    );
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]?.type).toBe(type);
    expect(doc.content[0]?.content).toHaveLength(3);
  });

  it("drops the trailing empty paragraph of a note without image", async () => {
    existingNote([paragraph("Lundi"), { type: "paragraph" }]);

    const doc = await append("Mardi");

    expect(doc).toEqual({
      type: "doc",
      content: [paragraph("Lundi"), paragraph("Mardi")],
    });
  });

  // Note avec image : blocs accolés, l'ajout repris du document déjà filtré.
  const withImage = (): JSONContent[] => [
    paragraph("Lundi"),
    {
      type: "image",
      attrs: { attachmentId: "capture 1.png", alt: "", editorWidth: 40 },
    },
  ];

  it("appends the filtered blocks after a note with an image", async () => {
    existingNote(withImage());

    const doc = await append("Mardi");

    expect(doc).toEqual({
      type: "doc",
      content: [...withImage(), paragraph("Mardi")],
    });
  });

  it("drops trailing empty paragraphs before the added blocks", async () => {
    existingNote([
      ...withImage(),
      { type: "paragraph" },
      { type: "paragraph" },
    ]);

    const doc = await append("Mardi");

    expect(doc).toEqual({
      type: "doc",
      content: [...withImage(), paragraph("Mardi")],
    });
  });

  // Le lot rognait l'ajout (trim() du Markdown) : ses paragraphes vides de
  // tête et de fin ne s'ajoutent pas non plus après une note avec image.
  it.each([
    ["non-breaking spaces", "&nbsp;\n\nMardi\n\n&nbsp;"],
    ["line breaks", "<br>\n\nMardi\n\n<br>"],
  ])(
    "trims the empty paragraphs around the added blocks (%s)",
    async (_, content) => {
      existingNote(withImage());

      const doc = await append(content);

      expect(doc).toEqual({
        type: "doc",
        content: [...withImage(), paragraph("Mardi")],
      });
    },
  );

  it("does not turn an escaped remote image into an image", async () => {
    // json2md réécrit « \\\![y](…) » en « \\![y](…) », qu'un second md2json
    // sans filtre relisait comme une image distante.
    const added = "Mardi \\\\\\![y](https://exemple.invalid/p.png)";
    existingNote(withImage());

    const doc = await append(added);

    expect(images(doc)).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
    expect(doc).toEqual({
      type: "doc",
      content: [
        ...withImage(),
        ...(md2json(added, { stripRemoteImages: true }).content ?? []),
      ],
    });
  });

  it("keeps a note with an image as is when nothing is added", async () => {
    existingNote(withImage());

    expect(await append("")).toEqual({ type: "doc", content: withImage() });
  });

  it("merges in Markdown when the JSON body cannot be read", async () => {
    mocks.loadSnapshot.mockResolvedValue({
      rawContent: "{pas du JSON",
      rawContentFormat: "prosemirror_json",
      rawMarkdown: "Lundi",
    });

    const doc = await append("Mardi");

    expect(json2md(doc as never).trim()).toBe("Lundi\n\nMardi");
  });

  it("keeps a note without image when nothing is added", async () => {
    existingNote([paragraph("Lundi")]);

    expect(await append("")).toEqual({
      type: "doc",
      content: [paragraph("Lundi")],
    });
  });

  it("writes an empty document for an empty note and empty content", async () => {
    existingNote([{ type: "paragraph" }]);

    expect(await append("")).toEqual(md2json(""));
  });

  it("writes the added content alone without a snapshot", async () => {
    mocks.loadSnapshot.mockResolvedValue(null);

    expect(await append("Mardi")).toEqual({
      type: "doc",
      content: [paragraph("Mardi")],
    });
  });
});
