import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applyProposalReview: vi.fn((_id: string, _client?: unknown) =>
    Promise.resolve(),
  ),
  declineProposalReview: vi.fn((_id: string, _client?: unknown) =>
    Promise.resolve(),
  ),
  proposals: [] as Array<Record<string, unknown>>,
  imageContext: { body: null, knownIds: new Set() } as
    | { body: string | null; knownIds: ReadonlySet<string> }
    | undefined,
}));

vi.mock("streamdown", () => ({
  defaultRehypePlugins: {},
  Streamdown: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="markdown">{children}</div>
  ),
}));

vi.mock("~/session/hooks/useAttachmentResolver", () => ({
  useAttachmentResolver: () => () => null,
}));

vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock("~/session/queries", () => ({
  usePendingSessionProposals: () => mocks.proposals,
  useProposalImageContext: () => mocks.imageContext,
}));

vi.mock("~/session/proposal-review", async () => {
  const actual = await vi.importActual<
    typeof import("~/session/proposal-review")
  >("~/session/proposal-review");
  return {
    ...actual,
    applyProposalReview: mocks.applyProposalReview,
    declineProposalReview: mocks.declineProposalReview,
  };
});

import { SummaryProposalReview, useSummaryProposal } from "./summary-review";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";

// Contexte d'images rétabli après chaque test, même en échec : un test qui
// le met à `undefined` ne laisse pas les suivants en chargement (issue 800).
afterEach(() => {
  mocks.imageContext = { body: null, knownIds: new Set() };
});

const proposal = {
  id: "request-1",
  currentMarkdown: "## Décisions\n\n- Livrer lundi\n- Garder le budget",
  proposedMarkdown: "## Décisions\n\n- Livrer lundi",
  loading: false,
};

describe("SummaryProposalReview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the proposal as a readable diff, not raw markdown", () => {
    render(<SummaryProposalReview sessionId="session-1" proposal={proposal} />);

    const review = screen.getByRole("region", {
      name: "Proposed summary edit",
    });
    expect(review.querySelector("del")?.textContent).toContain(
      "- Garder le budget",
    );
    expect(review.querySelector("ins")).toBeNull();
    // Chaque bloc passe par le rendu markdown, pas un <pre> de diff brut.
    expect(review.querySelectorAll("[data-testid='markdown']").length).toBe(2);
    expect(review.querySelector("pre")).toBeNull();
    expect(review.querySelector("del")?.className).toContain("line-through");
    expect(review.className).not.toMatch(/italic/);
  });

  it("applies or declines the proposal from the note", async () => {
    render(<SummaryProposalReview sessionId="session-1" proposal={proposal} />);

    fireEvent.click(screen.getByRole("button", { name: "Apply to summary" }));
    await waitFor(() => {
      expect(mocks.applyProposalReview).toHaveBeenCalledWith(
        "request-1",
        expect.anything(),
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Decline" }));
    await waitFor(() => {
      expect(mocks.declineProposalReview).toHaveBeenCalledWith(
        "request-1",
        expect.anything(),
      );
    });
  });

  it("shows a translated error when the review cannot be saved", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    mocks.applyProposalReview.mockRejectedValueOnce(
      new Error("Raw English failure"),
    );
    render(<SummaryProposalReview sessionId="session-1" proposal={proposal} />);

    fireEvent.click(screen.getByRole("button", { name: "Apply to summary" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "This edit could not be saved. Try again.",
    );
    consoleError.mockRestore();
  });

  it("shows no diff and cannot be applied while the images load", () => {
    render(
      <SummaryProposalReview
        sessionId="session-1"
        proposal={{
          id: "request-1",
          currentMarkdown: "",
          proposedMarkdown: "",
          loading: true,
        }}
      />,
    );

    const review = screen.getByRole("region", {
      name: "Proposed summary edit",
    });
    expect(review.querySelector("[data-testid='markdown']")).toBeNull();
    expect(review.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Apply to summary" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("useSummaryProposal", () => {
  beforeEach(() => {
    usePendingEditStore.setState({ edits: new Map() });
    mocks.proposals = [];
  });

  it("waits for the images of the note before showing a diff", () => {
    mocks.imageContext = undefined;
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown: "Avant",
        proposedMarkdown: "Après",
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current).toEqual({
      id: "proposal-1",
      currentMarkdown: "",
      proposedMarkdown: "",
      loading: true,
    });
  });

  it("follows a chat proposal waiting for approval on the shown summary", () => {
    usePendingEditStore.getState().addEdit({
      requestId: "request-1",
      sessionId: "session-1",
      target: { kind: "summary", enhancedNoteId: "summary-1" },
      currentContent: "Avant",
      proposedContent: "Après",
      source: "chat",
      resolve: vi.fn(),
    });

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current).toEqual({
      id: "request-1",
      currentMarkdown: "Avant",
      proposedMarkdown: "Après",
      loading: false,
    });

    const other = renderHook(() =>
      useSummaryProposal("session-1", "summary-2"),
    );
    expect(other.result.current).toBeNull();
  });

  it("falls back to a stored pending proposal (CLI, MCP, after a restart)", () => {
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown: "Avant",
        proposedMarkdown: "Après",
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current).toEqual({
      id: "proposal-1",
      currentMarkdown: "Avant",
      proposedMarkdown: "Après",
      loading: false,
    });
  });
});

describe("useSummaryProposal with an attached image", () => {
  beforeEach(() => {
    usePendingEditStore.setState({ edits: new Map() });
    mocks.proposals = [];
  });

  it("names the attachment of a stored proposal by its id (CLI, MCP)", () => {
    mocks.imageContext = {
      body: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { attachmentId: "capture 1.png", alt: "Tableau blanc" },
          },
        ],
      }),
      knownIds: new Set(),
    };
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown:
          '## Décisions\n\n![Tableau blanc](<> "char-editor-width=80")',
        proposedMarkdown: "## Décisions",
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current?.currentMarkdown).toBe(
      '## Décisions\n\n![Tableau blanc](attachment://capture%201.png "char-editor-width=80")',
    );
  });

  // Côté proposé (issue 800) : l'image écrite sans identifiant par le CLI ou
  // le MCP est rapprochée de la note, sans quoi le diff la montre retirée.
  it("names the attachment on the proposed side too", () => {
    mocks.imageContext = {
      body: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { attachmentId: "capture 1.png", alt: "Tableau blanc" },
          },
        ],
      }),
      knownIds: new Set(),
    };
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown:
          '## Décisions\n\n![Tableau blanc](<> "char-editor-width=80")',
        proposedMarkdown:
          '## Décisions révisées\n\n![Tableau blanc](<> "char-editor-width=80")',
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current?.proposedMarkdown).toBe(
      '## Décisions révisées\n\n![Tableau blanc](attachment://capture%201.png "char-editor-width=80")',
    );
  });

  it("keeps an identifier written by the agent on the proposed side", () => {
    mocks.imageContext = {
      body: JSON.stringify({
        type: "doc",
        content: [
          { type: "image", attrs: { attachmentId: "a.png", alt: "" } },
          { type: "image", attrs: { attachmentId: "b.png", alt: "" } },
        ],
      }),
      knownIds: new Set(),
    };
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown: "![](<>)\n\n![](<>)",
        proposedMarkdown: "![](attachment://b.png)",
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current?.proposedMarkdown).toBe("![](attachment://b.png)");
  });

  // Issue 800, relecture = application : « capture 2.png » est sur le disque
  // mais pas dans la note, qui montre « capture 1.png » de même texte
  // alternatif. L'application garde capture 2 ; la relecture aussi.
  it("keeps an identifier known from the session folder on the proposed side", () => {
    mocks.imageContext = {
      body: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { attachmentId: "capture 1.png", alt: "Tableau" },
          },
        ],
      }),
      knownIds: new Set(["capture 1.png", "capture 2.png"]),
    };
    mocks.proposals = [
      {
        id: "proposal-1",
        sessionId: "session-1",
        kind: "summary_replace",
        targetId: "summary-1",
        status: "pending",
        currentMarkdown: "![Tableau](<>)",
        proposedMarkdown: "![Tableau](attachment://capture%202.png)",
      },
    ];

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    expect(result.current?.currentMarkdown).toBe(
      "![Tableau](attachment://capture%201.png)",
    );
    expect(result.current?.proposedMarkdown).toBe(
      "![Tableau](attachment://capture%202.png)",
    );
  });

  // Issue 800 : la proposition du chat en attente passe par le même
  // rapprochement ; sans quoi la relecture montrait l'image retirée alors
  // qu'« Appliquer » la garde.
  it("matches the image of a chat proposal waiting for approval", () => {
    mocks.imageContext = {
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
    };
    usePendingEditStore.getState().addEdit({
      requestId: "request-1",
      sessionId: "session-1",
      target: { kind: "summary", enhancedNoteId: "summary-1" },
      currentContent: 'Avant\n\n![Tableau]( "char-editor-width=60")',
      proposedContent: 'Après\n\n![Tableau]( "char-editor-width=60")',
      source: "chat",
      resolve: vi.fn(),
    });

    const { result } = renderHook(() =>
      useSummaryProposal("session-1", "summary-1"),
    );
    const image =
      '![Tableau](attachment://capture%201.png "char-editor-width=60")';
    expect(result.current?.currentMarkdown).toBe(`Avant\n\n${image}`);
    expect(result.current?.proposedMarkdown).toBe(`Après\n\n${image}`);
  });
});
