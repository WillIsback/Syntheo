import { beforeEach, describe, expect, it, vi } from "vitest";

import { bodyWith, proposalFixtures } from "./proposals-images-fixtures";

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  executeTransaction: vi.fn(
    (_statements: Array<{ sql: string; params: unknown[] }>) =>
      Promise.resolve([1]),
  ),
  persistChatSessionProposal: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  setSessionProposalStatus: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  attachmentList: vi.fn((_sessionId: string): Promise<unknown> =>
    Promise.resolve({ status: "ok", data: [] }),
  ),
}));

vi.mock("@syntheo/plugin-session", () => ({
  commands: {
    persistChatSessionProposal: mocks.persistChatSessionProposal,
    setSessionProposalStatus: mocks.setSessionProposalStatus,
  },
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    deleteSessionFolder: vi.fn(() =>
      Promise.resolve({ status: "ok", data: null }),
    ),
    attachmentList: mocks.attachmentList,
  },
}));

vi.mock("~/db", () => ({
  executeTransaction: mocks.executeTransaction,
  liveQueryClient: { execute: mocks.execute },
}));

import { applySessionProposal } from "~/session/queries";

const {
  mockProposal,
  knownAttachments,
  writtenDoc,
  writtenImages,
  writtenText,
} = proposalFixtures(mocks);

// Texte de chaque paragraphe de premier niveau du corps écrit.
function writtenParagraphs(): string[] {
  return (writtenDoc().content ?? []).flatMap((node) => {
    const { type, content } = node as {
      type?: string;
      content?: Array<{ text?: string }>;
    };
    return type === "paragraph"
      ? [(content ?? []).map((child) => child.text ?? "").join("")]
      : [];
  });
}

// Application d'une proposition qui contient des images jointes (issue 800) :
// seuls la base et les commandes Tauri sont simulées ; la conversion Markdown
// vers ProseMirror et le rapprochement sont les vrais.
describe("applySessionProposal with attached images", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockReset();
    mocks.attachmentList.mockReset();
    knownAttachments();
  });

  it("keeps an attachment:// image of a known attachment, with its width", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed:
        '## Décisions\n\n![Tableau](attachment://capture%201.png "char-editor-width=60")',
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    const [image] = writtenImages();
    expect(image).toMatchObject({
      attachmentId: "capture 1.png",
      alt: "Tableau",
      editorWidth: 60,
    });
    expect(image).not.toHaveProperty("src");
    expect(image).not.toHaveProperty("path");
    expect(mocks.setSessionProposalStatus).toHaveBeenCalledWith({
      proposal_id: "proposal-1",
      status: "applied",
    });
  });

  it("matches the chat form, an image without address, to the note image", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed: 'Après\n\n![Tableau]( "char-editor-width=60")',
      body: bodyWith({
        attachmentId: "capture 1.png",
        alt: "Tableau",
        editorWidth: 60,
      }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 60,
      }),
    ]);
  });

  it("takes the width back from the note when the Markdown has none (CLI, MCP)", async () => {
    knownAttachments("capture 1.png", "schéma (v2).png");
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)\n\n![](<>)",
      body: bodyWith(
        { attachmentId: "capture 1.png", alt: "Tableau", editorWidth: 45 },
        { attachmentId: "schéma (v2).png", alt: "", editorWidth: 30 },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 45,
      }),
      expect.objectContaining({
        attachmentId: "schéma (v2).png",
        editorWidth: 30,
      }),
    ]);
  });

  it("keeps the explicit identifier when two images share an alt text", async () => {
    knownAttachments("a.png", "b.png");
    const body = bodyWith(
      { attachmentId: "a.png", alt: "" },
      { attachmentId: "b.png", alt: "" },
    );
    mockProposal({ proposed: "Après\n\n![](attachment://b.png)", body });

    await applySessionProposal("proposal-1");
    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
    ]);

    vi.clearAllMocks();
    mocks.execute.mockReset();
    mockProposal({
      proposed: "![](attachment://b.png)\n\n![](attachment://a.png)",
      body,
    });
    await applySessionProposal("proposal-1");
    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
      "a.png",
    ]);
  });

  // Le chat retire la première de deux images sans texte alternatif et renvoie
  // la seconde sans identifiant, avec sa largeur : c'est elle qui reste.
  it("keeps the note image whose width the chat form names, when it is the only one", async () => {
    knownAttachments("a.png", "b.png");
    mockProposal({
      proposed: 'Après\n\n![]( "char-editor-width=60")',
      body: bodyWith(
        { attachmentId: "a.png", alt: "", editorWidth: 40 },
        { attachmentId: "b.png", alt: "", editorWidth: 60 },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "b.png", editorWidth: 60 }),
    ]);
  });

  it("matches images in the order of the note when widths are equal", async () => {
    knownAttachments("a.png", "b.png");
    mockProposal({
      proposed: 'Après\n\n![]( "char-editor-width=60")',
      body: bodyWith(
        { attachmentId: "a.png", alt: "", editorWidth: 60 },
        { attachmentId: "b.png", alt: "", editorWidth: 60 },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "a.png",
    ]);
  });

  it("keeps both identifiers when a proposal only reorders images", async () => {
    knownAttachments("a.png", "b.png");
    mockProposal({
      proposed: "![Beta]()\n\n![Alpha]()",
      body: bodyWith(
        { attachmentId: "a.png", alt: "Alpha" },
        { attachmentId: "b.png", alt: "Beta" },
      ),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages().map((image) => image.attachmentId)).toEqual([
      "b.png",
      "a.png",
    ]);
  });

  it("keeps an image of the memo", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      kind: "memo_replace",
      proposed: "Mémo réécrit\n\n![Tableau](attachment://capture%201.png)",
      body: bodyWith({
        attachmentId: "capture 1.png",
        alt: "Tableau",
        editorWidth: 50,
      }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 50,
      }),
    ]);
  });

  it("keeps an image already in the note when the attachment list fails", async () => {
    mocks.attachmentList.mockResolvedValue({ status: "error", error: "io" });
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");
    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);

    vi.clearAllMocks();
    mocks.execute.mockReset();
    mocks.attachmentList.mockRejectedValue(new Error("plugin unavailable"));
    mockProposal({
      proposed: "![Tableau](attachment://capture%201.png)",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });
    await applySessionProposal("proposal-1");
    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
  });

  it("keeps an attachment of the session that the note does not show yet", async () => {
    knownAttachments("capture 2.png");
    mockProposal({
      proposed: "![Plan](attachment://capture%202.png)",
      body: bodyWith(),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 2.png" }),
    ]);
  });

  it("still reduces unknown, remote and escaping images to their alt text", async () => {
    knownAttachments("capture 1.png");
    // La note a une image de même texte alternatif, que la proposition garde
    // par son identifiant : aucune des autres ne peut la prendre, chacune
    // retombe sur son texte alternatif.
    mockProposal({
      proposed: [
        "![Tableau](attachment://capture%201.png)",
        "![Tableau](attachment://autre.png) Inconnue",
        "![Tableau](https://exemple.test/a.png) Distante",
        "![Tableau](file:///tmp/a.png) Locale",
        "![Tableau](data:text/html;base64,PGI+) Donnée",
        "![Tableau](attachment://..%2F..%2Fsecret) Secret",
      ].join("\n\n"),
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "capture 1.png" }),
    ]);
    expect(writtenParagraphs()).toEqual(
      ["Inconnue", "Distante", "Locale", "Donnée", "Secret"].map(
        (label) => `Tableau ${label}`,
      ),
    );
    const text = writtenText();
    for (const leak of [
      "exemple.test",
      "file:",
      "data:",
      "secret)",
      "autre.png",
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it("does not take a file of the folder that is not an image", async () => {
    knownAttachments("compte-rendu.pdf", "photo.JPG");
    mockProposal({
      proposed:
        "![Rapport](attachment://compte-rendu.pdf)\n\n![Photo](attachment://photo.JPG)",
      body: bodyWith(),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({ attachmentId: "photo.JPG" }),
    ]);
    expect(writtenText()).toContain('"text":"Rapport"');
  });

  it("removes an image that the proposal leaves out", async () => {
    knownAttachments("capture 1.png");
    mockProposal({
      proposed: "## Décisions\n\n- Livrer lundi",
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([]);
  });

  it("keeps a shared attachment shared", async () => {
    mockProposal({
      proposed: "![Logo](attachment://logo.png)",
      body: bodyWith({ sharedAttachmentId: "logo.png", alt: "Logo" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        sharedAttachmentId: "logo.png",
        attachmentId: null,
      }),
    ]);
  });
});
