import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadSessionProposal: vi.fn(),
  applySessionProposal: vi.fn(),
  declineSessionProposal: vi.fn(),
  close: vi.fn(),
  tabs: [] as Array<Record<string, unknown>>,
  useSessionSummary: vi.fn(),
  useEnhancedNote: vi.fn(),
  useProposalImageContext: vi.fn(),
  diffFiles: [] as Array<{ oldFile: unknown; newFile: unknown }>,
}));

vi.mock("@pierre/diffs/react", () => ({
  MultiFileDiff: (props: { oldFile: unknown; newFile: unknown }) => {
    mocks.diffFiles.push(props);
    return <div data-testid="diff" />;
  },
}));

vi.mock("~/shared/main", () => ({
  StandardContentWrapper: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("~/session/queries", () => ({
  loadSessionProposal: mocks.loadSessionProposal,
  applySessionProposal: mocks.applySessionProposal,
  declineSessionProposal: mocks.declineSessionProposal,
  useSessionSummary: mocks.useSessionSummary,
  useEnhancedNote: mocks.useEnhancedNote,
  useProposalImageContext: mocks.useProposalImageContext,
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: {
    getState: () => ({
      tabs: mocks.tabs,
      close: mocks.close,
    }),
  },
}));

import { TabContentEdit } from "./tab-content";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";

const tab = {
  type: "edit" as const,
  requestId: "proposal-1",
  active: true,
  pinned: false,
  slotId: "slot-1",
};

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TabContentEdit tab={tab} />
    </QueryClientProvider>,
  );
}

describe("TabContentEdit", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    usePendingEditStore.setState({ edits: new Map() });
    mocks.tabs = [tab];
    mocks.applySessionProposal.mockResolvedValue(undefined);
    mocks.declineSessionProposal.mockResolvedValue(undefined);
    mocks.useSessionSummary.mockReturnValue({ title: "Planning" });
    mocks.useEnhancedNote.mockReturnValue({ title: "Summary" });
    mocks.useProposalImageContext.mockReturnValue({
      body: null,
      knownIds: new Set(),
    });
    mocks.diffFiles = [];
    mocks.loadSessionProposal.mockResolvedValue({
      id: "proposal-1",
      sessionId: "session-1",
      kind: "summary_replace",
      targetId: "summary-1",
      currentMarkdown: "Current",
      proposedMarkdown: "Proposed",
      status: "pending",
      source: "cli",
    });
  });

  it("loads a CLI proposal from the database and applies it", async () => {
    renderTab();

    expect(await screen.findByText("Planning")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply to summary" }));

    await waitFor(() => {
      expect(mocks.applySessionProposal).toHaveBeenCalledWith("proposal-1");
    });
    expect(mocks.close).toHaveBeenCalledWith(tab);
  });

  it("declines a database-backed proposal without auto-writing", async () => {
    renderTab();

    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() => {
      expect(mocks.declineSessionProposal).toHaveBeenCalledWith("proposal-1");
    });
    expect(mocks.applySessionProposal).not.toHaveBeenCalled();
  });

  it("shows a stale apply error without closing the review", async () => {
    mocks.applySessionProposal.mockRejectedValueOnce(
      new Error(
        "This proposal is stale. The meeting changed after it was created.",
      ),
    );
    renderTab();

    fireEvent.click(
      await screen.findByRole("button", { name: "Apply to summary" }),
    );

    expect(
      await screen.findByText(
        "This proposal is out of date: the meeting changed after it was created.",
      ),
    ).toBeTruthy();
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("waits for the images of the note before showing the diff", async () => {
    mocks.useProposalImageContext.mockReturnValue(undefined);
    renderTab();

    expect(await screen.findByText("Loading edit…")).toBeTruthy();
    expect(screen.queryByTestId("diff")).toBeNull();
  });

  // Issue 800 : contexte d'images en échec (requête rejetée après les
  // réessais) : l'onglet garde son en-tête et « Decline », seul « Apply »
  // reste désactivé, comme dans la relecture de l'étape Synthèse.
  it("keeps Decline when the images of the note cannot be loaded", async () => {
    mocks.useProposalImageContext.mockImplementation(
      () =>
        useQuery({
          queryKey: ["images-en-echec"],
          queryFn: () => Promise.reject(new Error("lecture impossible")),
          retry: false,
        }).data,
    );
    renderTab();

    const decline = await screen.findByRole("button", { name: "Decline" });
    expect(screen.getByText("Planning")).toBeTruthy();
    expect(screen.getByText("Loading edit…")).toBeTruthy();
    expect(screen.queryByTestId("diff")).toBeNull();
    const apply = screen.getByRole("button", { name: "Apply to summary" });
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    expect((decline as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(apply);
    fireEvent.click(decline);
    // Jusqu'à la fermeture de l'onglet : le refus finit après son premier
    // `await`, il ne doit pas déborder sur le test suivant (même requête).
    await waitFor(() => expect(mocks.close).toHaveBeenCalledWith(tab));
    expect(mocks.declineSessionProposal).toHaveBeenCalledWith("proposal-1");
    expect(mocks.applySessionProposal).not.toHaveBeenCalled();
  });

  // Issue 800 : le diff brut du mémo montre le Markdown que l'application
  // enregistre, images rapprochées comprises.
  it("shows the memo images as applying writes them", async () => {
    mocks.useProposalImageContext.mockReturnValue({
      body: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: {
              attachmentId: "capture 1.png",
              alt: "Tableau",
              editorWidth: 60,
            },
          },
        ],
      }),
      knownIds: new Set(["capture 1.png"]),
    });
    usePendingEditStore.getState().addEdit({
      requestId: "proposal-1",
      sessionId: "session-1",
      target: { kind: "memo" },
      currentContent: '![Tableau]( "char-editor-width=60")',
      proposedContent: 'Mémo\n\n![Tableau]( "char-editor-width=60")',
      source: "chat",
      resolve: vi.fn(),
    });
    renderTab();

    await screen.findByTestId("diff");
    const image =
      '![Tableau](attachment://capture%201.png "char-editor-width=60")';
    expect(mocks.diffFiles[mocks.diffFiles.length - 1]).toEqual({
      oldFile: { name: "memo.md", contents: image },
      newFile: { name: "memo.md", contents: `Mémo\n\n${image}` },
      options: { diffStyle: "unified" },
    });
    // Le document du mémo est celui de la proposition enregistrée (rawNoteId
    // quand le mémo n'a pas l'identifiant de la session), comme à l'application.
    expect(mocks.useProposalImageContext).toHaveBeenLastCalledWith({
      proposalId: "proposal-1",
      sessionId: "session-1",
      targetId: "",
    });
  });
});
