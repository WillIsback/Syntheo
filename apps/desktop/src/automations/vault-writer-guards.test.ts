import { beforeEach, describe, expect, it, vi } from "vitest";

import { json2md, type JSONContent, md2json } from "@syntheo/editor/markdown";
import { schema as noteSchema } from "@syntheo/editor/note";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  loadSnapshot: vi.fn(),
  updateSession: vi.fn(),
}));

vi.mock("~/db", () => ({ liveQueryClient: { execute: mocks.execute } }));
vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSnapshot,
}));
vi.mock("~/session/folder-catalog", () => ({ createNamedFolder: vi.fn() }));
vi.mock("~/session/queries/creation", () => ({ createSession: vi.fn() }));
vi.mock("~/session/queries/folders", () => ({
  loadFolderPaths: vi.fn(async () => []),
}));
vi.mock("~/session/queries/sessions", () => ({
  updateSession: mocks.updateSession,
}));

import { writeVaultNote } from "./vault-writer";

// Gardes de l'ajout d'automatisation à une note existante : aucune image
// distante fabriquée par la relecture du Markdown fusionné (issue 838), et
// aucune perte du contenu d'une note qui porte une pastille d'application ou
// un lien de note (issue 839).

function paragraph(text: string): JSONContent {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

function editorNote(content: JSONContent[]) {
  const doc = { type: "doc", content };
  mocks.loadSnapshot.mockResolvedValue({
    rawContent: JSON.stringify(doc),
    rawContentFormat: "prosemirror_json",
    rawMarkdown: json2md(doc),
  });
}

function legacyNote(markdown: string) {
  mocks.loadSnapshot.mockResolvedValue({
    rawContent: markdown,
    rawContentFormat: "markdown",
    rawMarkdown: markdown,
  });
}

async function append(content: string): Promise<JSONContent> {
  await writeVaultNote({
    folder: "",
    title: "Journal Lumen",
    content,
    mode: "append",
  });
  const patch = mocks.updateSession.mock.calls[0]?.[1] as { raw_md: string };
  const doc = JSON.parse(patch.raw_md) as JSONContent;
  expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
  return doc;
}

function imageSrcs(doc: unknown): unknown[] {
  const found: unknown[] = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as {
      type?: string;
      attrs?: Record<string, unknown>;
      content?: unknown[];
    };
    if (node.type === "image") found.push(node.attrs?.src);
    node.content?.forEach(visit);
  };
  visit(doc);
  return found;
}

// « \\\![y](…) » : trois barres obliques inverses, le « ! » échappé n'est pas
// une image à la première lecture. Jusqu'à prosemirror-markdown 1.13, json2md
// le réécrivait « \\![y](…) », qu'une relecture sans filtre lisait comme une
// image distante ; les gardes restent en place même si le sérialiseur est corrigé.
const ESCAPED = "Mardi \\\\\\![y](https://exemple.invalid/p.png)";

describe("writeVaultNote append guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue([{ id: "note-1" }]);
  });

  // prosemirror-markdown 1.14 a corrigé le défaut du sérialiseur (barres
  // obliques devant « ! ») : l'aller-retour garde le texte échappé.
  it("the escaped input stays text across a serializer round trip", () => {
    const added = md2json(ESCAPED, { stripRemoteImages: true });
    expect(imageSrcs(added)).toEqual([]);
    expect(json2md(added)).toBe(ESCAPED);
    expect(imageSrcs(md2json(json2md(added)))).toEqual([]);
  });

  it("adds no remote image to an editor note without image", async () => {
    editorNote([paragraph("Lundi")]);

    const doc = await append(ESCAPED);

    expect(imageSrcs(doc)).toEqual([]);
    expect(doc).toEqual({
      type: "doc",
      content: [
        paragraph("Lundi"),
        ...(md2json(ESCAPED, { stripRemoteImages: true }).content ?? []),
      ],
    });
  });

  it("adds no remote image to a legacy Markdown note", async () => {
    legacyNote("Lundi");

    const doc = await append(ESCAPED);

    expect(imageSrcs(doc)).toEqual([]);
    expect(json2md(doc)).toContain("Lundi");
  });

  it("keeps the remote image a legacy Markdown note already had", async () => {
    legacyNote("Lundi ![Avant](https://exemple.invalid/avant.png)");

    const doc = await append(ESCAPED);

    expect(imageSrcs(doc)).toEqual(["https://exemple.invalid/avant.png"]);
  });

  it("adds no remote image when the merged note is unreadable JSON", async () => {
    mocks.loadSnapshot.mockResolvedValue({
      rawContent: "{pas du JSON",
      rawContentFormat: "prosemirror_json",
      rawMarkdown: "Lundi",
    });

    const doc = await append(ESCAPED);

    expect(imageSrcs(doc)).toEqual([]);
  });

  // Même entrée échappée vers une adresse `attachment://` : le filtre de
  // première lecture la retire, la relecture en faisait une image jointe que
  // la garde ne comptait pas (issue 838).
  it.each([
    ["a legacy Markdown note", () => legacyNote("Lundi")],
    ["an editor note without image", () => editorNote([paragraph("Lundi")])],
  ])(
    "adds no attachment image from an escaped input to %s",
    async (_, setup) => {
      setup();

      const doc = await append("Mardi \\\\\\![y](attachment://x.png)");

      expect(imageSrcs(doc)).toEqual([]);
      expect(JSON.stringify(doc)).not.toContain("attachmentId");
    },
  );

  // Une image générée (`data:image`) déjà dans une note héritée n'empêche pas
  // la fusion en Markdown : la garde ne compte que les autres adresses.
  it("merges a legacy note with a generated image as before", async () => {
    const before = "Lundi ![g](data:image/png;base64,iVBORw0KGgo=)";
    legacyNote(before);

    const doc = await append("Mardi");

    expect(doc).toEqual(oldMerge(before, "Mardi"));
    expect(imageSrcs(doc)).toEqual(["data:image/png;base64,iVBORw0KGgo="]);
  });

  // Note de l'éditeur dont le texte existant porte déjà l'entrée échappée :
  // la relecture de son propre Markdown ne doit pas non plus en faire une
  // image.
  it("does not turn the existing text of a note into an image", async () => {
    const existing = md2json(ESCAPED, { stripRemoteImages: true }).content!;
    editorNote(existing);

    const doc = await append("Mercredi");

    expect(imageSrcs(doc)).toEqual([]);
    expect(doc).toEqual({
      type: "doc",
      content: [...existing, paragraph("Mercredi")],
    });
  });

  // Non-régression : sans image fabriquée ni nœud appLink/session, la sortie
  // reste celle de l'ancienne fusion en Markdown.
  const oldMerge = (before: string, content: string) =>
    md2json(
      [
        before.trim(),
        json2md(md2json(content, { stripRemoteImages: true })).trim(),
      ]
        .filter(Boolean)
        .join("\n\n"),
    );
  const contents = [
    "Mardi",
    "- c",
    "1. c\n2. d",
    "## Titre\n\n> cité",
    "Mardi ![Distante](https://exemple.invalid/a.png)",
    "Texte \\*échappé\\* et `code`",
    "",
  ];
  const legacy = [
    "Lundi",
    "- a\n- b",
    "Lundi ![Avant](https://exemple.invalid/avant.png)",
    "| a | b |\n| - | - |\n| 1 | 2 |",
  ];

  it.each(legacy.flatMap((before) => contents.map((c) => [before, c])))(
    "merges legacy %j + %j as before",
    async (before, content) => {
      legacyNote(before);
      expect(await append(content)).toEqual(oldMerge(before, content));
    },
  );

  it.each(legacy.flatMap((before) => contents.map((c) => [before, c])))(
    "merges the editor note of %j + %j as before",
    async (before, content) => {
      const existing = md2json(before, { stripRemoteImages: true });
      editorNote(existing.content!);
      expect(await append(content)).toEqual(
        oldMerge(json2md(existing), content),
      );
    },
  );

  // Garde générale : une note de l'éditeur non vide dont le Markdown est vide
  // (json2md a levé) n'est jamais remplacée par l'ajout seul.
  it("keeps an editor note whose Markdown rendering is empty", async () => {
    mocks.loadSnapshot.mockResolvedValue({
      rawContent: JSON.stringify({
        type: "doc",
        content: [paragraph("Lundi")],
      }),
      rawContentFormat: "prosemirror_json",
      rawMarkdown: "",
    });

    expect(await append("Mardi")).toEqual({
      type: "doc",
      content: [paragraph("Lundi"), paragraph("Mardi")],
    });
  });

  const appLink: JSONContent = {
    type: "appLink",
    attrs: {
      provider: "github",
      kind: "issue",
      url: "https://github.com/lumen-labs/atelier/issues/12",
      owner: "lumen-labs",
      repo: "atelier",
      number: 12,
    },
  };
  const session: JSONContent = {
    type: "session",
    attrs: { sessionId: "note-2", status: null, checked: null },
    content: [paragraph("Revue du jeudi")],
  };

  it.each([
    [
      "an appLink node",
      [
        {
          type: "paragraph",
          content: [{ type: "text", text: "Lundi " }, appLink],
        },
      ],
    ],
    ["a session node", [paragraph("Lundi"), session]],
  ])("keeps a note holding %s", async (_, existing) => {
    editorNote(existing as JSONContent[]);

    const doc = await append("Mardi");

    expect(doc).toEqual({
      type: "doc",
      content: [...(existing as JSONContent[]), paragraph("Mardi")],
    });
  });
});
