import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  bodyWith,
  proposalFixtures,
} from "~/session/queries/proposals-images-fixtures";

// Aller-retour d'une image jointe dans le chat (issue 800) : le contexte du
// modèle porte `attachment://<nom du fichier>`, le modèle recopie la ligne,
// l'utilisateur approuve, et l'application (le vrai applySessionProposal,
// seules la base et les commandes Tauri étant simulées) garde l'image avec
// sa largeur.

type ProposalArgs = {
  id: string;
  session_id: string;
  kind: string;
  target_id: string;
  base_updated_at: string;
  current_markdown: string;
  proposed_markdown: string;
  source: string;
};

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  executeTransaction: vi.fn(
    (_statements: Array<{ sql: string; params: unknown[] }>) =>
      Promise.resolve([1]),
  ),
  persisted: [] as ProposalArgs[],
  persistChatSessionProposal: vi.fn(),
  setSessionProposalStatus: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  attachmentList: vi.fn((_sessionId: string): Promise<unknown> =>
    Promise.resolve({ status: "ok", data: [] }),
  ),
  loadSessionContentSnapshot: vi.fn(),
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

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    renderSessionTranscript: vi.fn(() =>
      Promise.resolve({ status: "ok", data: null }),
    ),
  },
}));

vi.mock("~/stt/meeting-chat-records", () => ({
  formatMeetingChatRecordsAsMarkdown: () => "",
  loadMeetingChatRecords: () => Promise.resolve([]),
}));

vi.mock("~/db", () => ({
  executeTransaction: mocks.executeTransaction,
  liveQueryClient: { execute: mocks.execute },
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/session/proposal-review", () => ({
  revealSummaryReviewInNote: () => false,
}));

import { buildEditMemoTool } from "./edit-memo";
import { buildEditSummaryTool } from "./edit-summary";

import { hydrateSessionContext } from "~/chat/context/session-context-hydrator";
import { usePendingEditStore } from "~/chat/tools/pending-edit-store";

const UPDATED_AT = "2026-08-26T00:00:00Z";
const { knownAttachments, writtenImages, writtenText } =
  proposalFixtures(mocks);

const body = bodyWith({
  attachmentId: "capture 1.png",
  alt: "Tableau",
  editorWidth: 60,
});

// Base simulée : la proposition enregistrée par le chat, puis le document
// visé (synthèse ou mémo) avec son corps actuel.
function mockDatabase() {
  mocks.persisted.length = 0;
  mocks.persistChatSessionProposal.mockImplementation((args: ProposalArgs) => {
    mocks.persisted.push(args);
    return Promise.resolve({ status: "ok", data: null });
  });
  mocks.execute.mockImplementation((sql: string) => {
    if (sql.includes("FROM session_proposals")) {
      return Promise.resolve(
        mocks.persisted.map((args) => ({
          ...args,
          status: "pending",
          created_at: UPDATED_AT,
          updated_at: UPDATED_AT,
        })),
      );
    }
    if (sql.includes("SELECT updated_at, body")) {
      return Promise.resolve([{ updated_at: UPDATED_AT, body }]);
    }
    return Promise.resolve([]);
  });
}

function imageLine(markdown: string | null | undefined): string {
  const line = (markdown ?? "")
    .split("\n")
    .find((candidate) => candidate.startsWith("![Tableau]("));
  if (!line) throw new Error("expected the image line in the chat context");
  return line;
}

const approve = (requestId: string) =>
  usePendingEditStore.getState().resolveEdit(requestId, true);

function summaryTool() {
  return buildEditSummaryTool({
    getSessionId: () => "session-1",
    getEnhancedNoteId: () => undefined,
    openEditTab: approve,
  }) as unknown as {
    execute: (params: unknown, options: unknown) => Promise<unknown>;
  };
}

function memoTool() {
  return buildEditMemoTool({
    getSessionId: () => "session-1",
    openEditTab: approve,
  }) as unknown as {
    execute: (params: unknown, options: unknown) => Promise<unknown>;
  };
}

describe("chat image round trip", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePendingEditStore.setState({ edits: new Map() });
    mockDatabase();
    knownAttachments("capture 1.png");
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      sessionId: "session-1",
      title: "Revue",
      createdAt: UPDATED_AT,
      rawNoteId: "session-1",
      rawContent: body,
      rawContentFormat: "json",
      rawMarkdown: 'Avant\n\n![Tableau]( "char-editor-width=60")',
      enhancedNotes: [
        {
          id: "summary-1",
          title: "Synthèse",
          content: body,
          contentFormat: "json",
          markdown: 'Avant\n\n![Tableau]( "char-editor-width=60")',
          templateId: "",
          position: 0,
        },
      ],
      participants: [],
    });
  });

  it("keeps a summary image whose line the model copied, with its width", async () => {
    const context = await hydrateSessionContext("session-1");
    const line = imageLine(context?.enhancedContent);
    expect(line).toContain("attachment://capture%201.png");

    await expect(
      summaryTool().execute(
        { content: `## Décisions\n\nTexte revu\n\n${line}` },
        { toolCallId: "request-1", messages: [] },
      ),
    ).resolves.toEqual({ status: "applied" });

    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        alt: "Tableau",
        editorWidth: 60,
      }),
    ]);
  });

  it("keeps a memo image whose line the model copied, with its width", async () => {
    const context = await hydrateSessionContext("session-1");
    const line = imageLine(context?.rawContent);
    expect(line).toContain("attachment://capture%201.png");

    await expect(
      memoTool().execute(
        { content: `Ordre du jour\n\n${line}` },
        { toolCallId: "request-1", messages: [] },
      ),
    ).resolves.toEqual({ status: "applied" });

    expect(mocks.persisted[0]).toMatchObject({ kind: "memo_replace" });
    expect(writtenImages()).toEqual([
      expect.objectContaining({
        attachmentId: "capture 1.png",
        editorWidth: 60,
      }),
    ]);
  });

  it("writes only the alt text of an image copied from another note", async () => {
    await expect(
      summaryTool().execute(
        {
          content:
            "Texte revu\n\n![Schéma](attachment://schema%20autre%20note.png)",
        },
        { toolCallId: "request-1", messages: [] },
      ),
    ).resolves.toEqual({ status: "applied" });

    expect(writtenImages()).toEqual([]);
    expect(writtenText()).toContain('"text":"Schéma"');
    expect(writtenText()).not.toContain("schema autre note");
  });
});
