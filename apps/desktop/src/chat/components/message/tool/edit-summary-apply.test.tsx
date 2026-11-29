import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Bouton « Appliquer » de la carte du chat (issue 800) : il reste direct,
// comme en 0.8.3. applySessionProposal relit lui-même le corps de la note et
// le dossier au moment d'écrire ; ce test vérifie que ce chemin écrit le même
// document que celui que la relecture montre. Base et commandes Tauri
// simulées ; carte, rapprochement, conversion et requêtes réels.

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
}));

vi.mock("streamdown", () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: { getState: () => ({ tabs: [], close: vi.fn() }) },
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

import { ToolEditSummary } from "./edit-summary";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";
import { useSummaryProposal } from "~/session/components/living-document/summary-review";
import { proposalDocument } from "~/session/proposal-attachment-images";
import { useProposalImageContext } from "~/session/queries";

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
  'Voir ![Tableau]( "char-editor-width=60") ci-dessous',
  "![Capture](attachment://capture%202.png)",
  "![Rapport](attachment://notes.pdf)",
].join("\n\n");

const part = {
  type: "tool-edit_summary",
  toolCallId: "proposal-1",
  state: "input-available",
  input: { content: proposed },
} as const;

function mockDatabase() {
  const row = {
    id: "proposal-1",
    session_id: "session-1",
    kind: "summary_replace",
    target_id: "summary-1",
    base_updated_at: "2026-08-26T00:00:00Z",
    current_markdown: "![Tableau](<>)",
    proposed_markdown: proposed,
    status: "pending",
    source: "chat",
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

describe("chat card Apply button", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    usePendingEditStore.setState({ edits: new Map() });
  });

  it("writes the same document as the review shows", async () => {
    mockDatabase();
    usePendingEditStore.getState().addEdit({
      requestId: "proposal-1",
      sessionId: "session-1",
      target: { kind: "summary", enhancedNoteId: "summary-1" },
      currentContent: '![Tableau]( "char-editor-width=40")',
      proposedContent: proposed,
      source: "chat",
      resolve: vi.fn(),
    });

    // Ce que la relecture montre, avec son propre contexte d'images.
    const { result } = renderHook(
      () => ({
        proposal: useSummaryProposal("session-1", "summary-1"),
        context: useProposalImageContext({
          proposalId: "proposal-1",
          sessionId: "session-1",
          targetId: "summary-1",
        }),
      }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.proposal?.loading).toBe(false);
      expect(result.current.context).toBeDefined();
    });
    const shown = result.current.proposal?.proposedMarkdown ?? "";
    const reviewed = JSON.stringify(
      proposalDocument(shown, result.current.context!),
    );

    // Application directe depuis la carte.
    render(<ToolEditSummary part={part} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply to summary" }));
    await waitFor(() => expect(mocks.executeTransaction).toHaveBeenCalled());

    const written = mocks.executeTransaction.mock.calls[0][0][0].params[0];
    expect(written).toBe(reviewed);
    expect(written).toContain('"attachmentId":"capture 1.png"');
    expect(written).toContain('"attachmentId":"capture 2.png"');
    expect(written).not.toContain("notes.pdf");
  });
});
