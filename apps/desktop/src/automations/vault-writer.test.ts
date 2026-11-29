import { beforeEach, describe, expect, it, vi } from "vitest";

import { json2md, type JSONContent } from "@syntheo/editor/markdown";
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
});
