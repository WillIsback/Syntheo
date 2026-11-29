import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Relecture = application (issue 800) : le Markdown affiché côté proposé est
// exactement celui que l'application donne à md2json. Base et commandes Tauri
// simulées ; rapprochement, conversion et requêtes de la relecture réels.

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  executeTransaction: vi.fn(
    (_statements: Array<{ sql: string; params: unknown[] }>) =>
      Promise.resolve([1]),
  ),
  setSessionProposalStatus: vi.fn(() =>
    Promise.resolve({ status: "ok", data: null }),
  ),
  attachmentList: vi.fn((_sessionId: string): Promise<unknown> =>
    Promise.resolve({ status: "ok", data: [] }),
  ),
  md2jsonInputs: [] as string[],
}));

vi.mock("@syntheo/editor/markdown", async () => {
  const actual = await vi.importActual<
    typeof import("@syntheo/editor/markdown")
  >("@syntheo/editor/markdown");
  return {
    ...actual,
    md2json: (
      markdown: string,
      options?: Parameters<typeof actual.md2json>[1],
    ) => {
      mocks.md2jsonInputs.push(markdown);
      return actual.md2json(markdown, options);
    },
  };
});

vi.mock("streamdown", () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("~/session/hooks/useAttachmentResolver", () => ({
  useAttachmentResolver: () => () => null,
}));

vi.mock("@syntheo/plugin-session", () => ({
  commands: { setSessionProposalStatus: mocks.setSessionProposalStatus },
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: { attachmentList: mocks.attachmentList },
}));

vi.mock("~/db", () => ({
  executeTransaction: mocks.executeTransaction,
  liveQueryClient: { execute: mocks.execute },
}));

import { useSummaryProposal } from "./summary-review";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";
import { applySessionProposal } from "~/session/queries";

// La note montre « capture 1.png » (texte alternatif « Tableau ») ;
// « capture 2.png » est sur le disque sans être dans la note, avec un PDF.
const body = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "image",
      attrs: { attachmentId: "capture 1.png", alt: "Tableau", editorWidth: 40 },
    },
  ],
});

const proposed = [
  "## Décisions",
  "![Tableau](attachment://capture%202.png)",
  'Voir ![Tableau]( "char-editor-width=60") ci-dessous',
  "![Rapport](attachment://notes.pdf)",
  "![Schéma](attachment://absent.png)",
].join("\n\n");

function mockDatabase(source: string) {
  const row = {
    id: "proposal-1",
    session_id: "session-1",
    kind: "summary_replace",
    target_id: "summary-1",
    base_updated_at: "2026-08-26T00:00:00Z",
    current_markdown: "![Tableau](<>)",
    proposed_markdown: proposed,
    status: "pending",
    source,
    created_at: "2026-08-26T00:00:00Z",
    updated_at: "2026-08-26T00:00:00Z",
  };
  mocks.execute.mockImplementation((sql: string) =>
    Promise.resolve(
      sql.includes("FROM session_proposals")
        ? [row]
        : sql.includes("SELECT updated_at, body")
          ? [{ updated_at: "2026-08-26T00:00:00Z", body }]
          : [],
    ),
  );
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: ["capture 1.png", "capture 2.png", "notes.pdf"].map(
      (attachmentId) => ({
        attachmentId,
        path: `/sessions/session-1/attachments/${attachmentId}`,
        extension: attachmentId.split(".").pop(),
        modifiedAt: "2026-08-26T00:00:00Z",
      }),
    ),
  });
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function shownThenApplied(): Promise<{ shown: string; applied: string }> {
  const { result } = renderHook(
    () => useSummaryProposal("session-1", "summary-1"),
    { wrapper },
  );
  await waitFor(() => expect(result.current?.loading).toBe(false));
  const shown = result.current?.proposedMarkdown ?? "";
  mocks.md2jsonInputs = [];
  await applySessionProposal("proposal-1");
  expect(mocks.md2jsonInputs).toHaveLength(1);
  return { shown, applied: mocks.md2jsonInputs[0] };
}

describe("summary review shows what applying writes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePendingEditStore.setState({ edits: new Map() });
    mocks.md2jsonInputs = [];
  });

  it("shows the Markdown given to md2json for a stored proposal (CLI, MCP)", async () => {
    mockDatabase("cli");

    const { shown, applied } = await shownThenApplied();

    expect(shown).toBe(applied);
    expect(shown).toContain("attachment://capture%202.png");
    expect(shown).toContain(
      '![Tableau](attachment://capture%201.png "char-editor-width=60")',
    );
    // Un PDF du dossier ou un identifiant absent n'est pas enregistré comme
    // image : la relecture montre déjà son texte alternatif seul.
    expect(shown).not.toContain("notes.pdf");
    expect(shown).not.toContain("absent.png");
    expect(shown.split("\n\n").slice(-2)).toEqual(["Rapport", "Schéma"]);
  });

  it("shows the Markdown given to md2json for a chat proposal waiting for approval", async () => {
    mockDatabase("chat");
    usePendingEditStore.getState().addEdit({
      requestId: "proposal-1",
      sessionId: "session-1",
      target: { kind: "summary", enhancedNoteId: "summary-1" },
      currentContent: '![Tableau]( "char-editor-width=40")',
      proposedContent: proposed,
      source: "chat",
      resolve: vi.fn(),
    });

    const { shown, applied } = await shownThenApplied();

    expect(shown).toBe(applied);
  });
});
