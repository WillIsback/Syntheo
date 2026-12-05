import { beforeEach, describe, expect, it, vi } from "vitest";

import { schema as noteSchema } from "@syntheo/editor/note";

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

const { mockProposal, knownAttachments, writtenDoc, writtenImages } =
  proposalFixtures(mocks);

const SRC = "attachment://capture%201.png";

// Tout document écrit par l'application d'une proposition doit être valide
// pour le schéma de la note (issue 800) : une image écrite au fil du texte
// sort de son paragraphe et devient un bloc voisin.
describe("applySessionProposal writes a document valid for the note schema", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockReset();
    mocks.attachmentList.mockReset();
    knownAttachments("capture 1.png");
  });

  const forms: Array<[string, string]> = [
    ["a list item", `- Point ![Tableau](${SRC})\n- Autre point`],
    ["a list item holding only the image", `- ![Tableau](${SRC})`],
    ["a task item", `- [ ] Vérifier ![Tableau](${SRC})`],
    ["the middle of a sentence", `Voir ![Tableau](${SRC}) ci-dessous`],
    ["a caption without blank line", `![Tableau](${SRC})\nLégende du tableau`],
    ["a quote", `> Voir ![Tableau](${SRC}) ci-dessous`],
    [
      "a table cell",
      `| Avant | Après |\n| --- | --- |\n| ![Tableau](${SRC}) | texte |`,
    ],
    ["a heading", `## Décisions ![Tableau](${SRC})`],
    [
      "the chat form in a sentence",
      'Voir ![Tableau]( "char-editor-width=60") ici',
    ],
  ];

  for (const [label, proposed] of forms) {
    it(`keeps the image of ${label} as a block`, async () => {
      mockProposal({
        proposed,
        body: bodyWith({
          attachmentId: "capture 1.png",
          alt: "Tableau",
          editorWidth: 60,
        }),
      });

      await applySessionProposal("proposal-1");

      const doc = writtenDoc();
      expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
      expect(writtenImages()).toEqual([
        expect.objectContaining({ attachmentId: "capture 1.png" }),
      ]);
    });
  }

  it("cuts the sentence around the image, without an empty paragraph", async () => {
    mockProposal({
      proposed: `Voir ![Tableau](${SRC}) ci-dessous`,
      body: bodyWith({ attachmentId: "capture 1.png", alt: "Tableau" }),
    });

    await applySessionProposal("proposal-1");

    expect(writtenDoc().content).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "Voir" }] },
      expect.objectContaining({ type: "image" }),
      { type: "paragraph", content: [{ type: "text", text: "ci-dessous" }] },
    ]);
  });
});
