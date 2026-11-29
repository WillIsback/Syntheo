import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Contexte d'images de la relecture (issue 800) : il lit le même document que
// l'application (celui de la proposition enregistrée) et n'est jamais servi
// d'un cache plus ancien que la relecture. Base et commandes Tauri simulées ;
// requêtes, rapprochement et conversion réels.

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

import { proposalMarkdownToApply } from "~/session/proposal-attachment-images";
import {
  applySessionProposal,
  useProposalImageContext,
} from "~/session/queries";

function noteBody(attachmentId: string): string {
  return JSON.stringify({
    type: "doc",
    content: [{ type: "image", attrs: { attachmentId, alt: "Tableau" } }],
  });
}

// Documents de la session par identifiant, proposition et dossier simulés.
function mockDatabase(input: {
  kind: "summary_replace" | "memo_replace";
  targetId: string;
  documents: Record<string, string>;
  proposed: string;
  attachments?: string[];
}) {
  const proposal = {
    id: "proposal-1",
    session_id: "session-1",
    kind: input.kind,
    target_id: input.targetId,
    base_updated_at: "2026-08-26T00:00:00Z",
    current_markdown: "Avant",
    proposed_markdown: input.proposed,
    status: "pending",
    source: "chat",
    created_at: "2026-08-26T00:00:00Z",
    updated_at: "2026-08-26T00:00:00Z",
  };
  mocks.execute.mockImplementation((sql: string, params: unknown[]) => {
    if (sql.includes("FROM session_proposals"))
      return Promise.resolve([proposal]);
    if (sql.includes("SELECT updated_at, body")) {
      const body = input.documents[String(params[0])];
      return Promise.resolve(
        body === undefined
          ? []
          : [{ updated_at: "2026-08-26T00:00:00Z", body }],
      );
    }
    return Promise.resolve([]);
  });
  mocks.attachmentList.mockResolvedValue({
    status: "ok",
    data: (input.attachments ?? []).map((attachmentId) => ({
      attachmentId,
      path: `/sessions/session-1/attachments/${attachmentId}`,
      extension: attachmentId.split(".").pop(),
      modifiedAt: "2026-08-26T00:00:00Z",
    })),
  });
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

function newClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

describe("useProposalImageContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.md2jsonInputs = [];
  });

  it("reads the memo document of the proposal when its id is not the session id", async () => {
    // Session ancienne : le mémo est le premier document « note », pas celui
    // dont l'identifiant est la session (edit-memo enregistre rawNoteId).
    mockDatabase({
      kind: "memo_replace",
      targetId: "note-7",
      documents: { "note-7": noteBody("capture 1.png") },
      proposed: "Mémo\n\n![Tableau]()",
    });
    const { result } = renderHook(
      () =>
        useProposalImageContext({
          proposalId: "proposal-1",
          sessionId: "session-1",
          targetId: "",
        }),
      { wrapper: wrapperFor(newClient()) },
    );
    await waitFor(() => expect(result.current).toBeDefined());

    expect(result.current?.body).toBe(noteBody("capture 1.png"));
    const shown = proposalMarkdownToApply(
      "Mémo\n\n![Tableau]()",
      result.current!,
    );
    await applySessionProposal("proposal-1");
    expect(mocks.md2jsonInputs).toEqual([shown]);
    expect(shown).toContain("attachment://capture%201.png");
  });

  it("does not serve an older cached context when a review mounts again", async () => {
    const client = newClient();
    mockDatabase({
      kind: "summary_replace",
      targetId: "summary-1",
      documents: { "summary-1": noteBody("capture 1.png") },
      proposed: "![Tableau](attachment://capture%202.png)",
      attachments: ["capture 1.png"],
    });
    const target = {
      proposalId: "proposal-1",
      sessionId: "session-1",
      targetId: "summary-1",
    };
    const first = renderHook(() => useProposalImageContext(target), {
      wrapper: wrapperFor(client),
    });
    await waitFor(() => expect(first.result.current).toBeDefined());
    first.unmount();

    // Entre-temps : la synthèse a changé et « capture 2.png » est enregistrée.
    mockDatabase({
      kind: "summary_replace",
      targetId: "summary-1",
      documents: { "summary-1": noteBody("capture 2.png") },
      proposed: "![Tableau](attachment://capture%202.png)",
      attachments: ["capture 1.png", "capture 2.png"],
    });
    const seen: Array<ReadonlySet<string> | undefined> = [];
    const second = renderHook(
      () => {
        const context = useProposalImageContext(target);
        seen.push(context?.knownIds);
        return context;
      },
      { wrapper: wrapperFor(client) },
    );
    await waitFor(() =>
      expect(second.result.current?.knownIds.has("capture 2.png")).toBe(true),
    );

    // Jamais l'ancien contexte (sans « capture 2.png ») pendant le rechargement.
    expect(
      seen.every((knownIds) => !knownIds || knownIds.has("capture 2.png")),
    ).toBe(true);
  });
});
