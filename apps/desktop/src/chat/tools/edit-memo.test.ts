import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadSessionContentSnapshot: vi.fn(),
  persistChatSessionProposal: vi.fn(),
  applySessionProposal: vi.fn(),
  declineSessionProposal: vi.fn(),
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/session/queries", () => ({
  persistChatSessionProposal: mocks.persistChatSessionProposal,
  applySessionProposal: mocks.applySessionProposal,
  declineSessionProposal: mocks.declineSessionProposal,
}));

import { buildEditMemoTool } from "./edit-memo";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";

describe("edit memo chat tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePendingEditStore.setState({ edits: new Map() });
    mocks.persistChatSessionProposal.mockResolvedValue(undefined);
    mocks.applySessionProposal.mockResolvedValue(undefined);
    mocks.declineSessionProposal.mockResolvedValue(undefined);
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      rawMarkdown: "Existing notes",
      rawNoteId: "session-1",
    });
  });

  it("persists meeting preparation and applies it after review", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      rawMarkdown: "",
      rawNoteId: "session-1",
    });
    const openEditTab = vi.fn((requestId: string) => {
      expect(usePendingEditStore.getState().edits.get(requestId)).toMatchObject(
        {
          sessionId: "session-1",
          target: { kind: "memo" },
          currentContent: "",
          proposedContent: "## Agenda\n\n- Review blockers",
          source: "chat",
        },
      );
      usePendingEditStore.getState().resolveEdit(requestId, true);
    });
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-1",
      openEditTab,
    });

    await expect(
      (editTool as any).execute(
        { content: "## Agenda\n\n- Review blockers" },
        { toolCallId: "request-1", messages: [] },
      ),
    ).resolves.toEqual({ status: "applied" });

    expect(mocks.persistChatSessionProposal).toHaveBeenCalledWith({
      id: "request-1",
      sessionId: "session-1",
      kind: "memo_replace",
      targetId: "session-1",
      currentMarkdown: "",
      proposedMarkdown: "## Agenda\n\n- Review blockers",
    });
    expect(openEditTab).toHaveBeenCalledWith("request-1");
    expect(mocks.applySessionProposal).toHaveBeenCalledWith("request-1");
  });

  // Issue 800 : la relecture et l'instantané désignent une image jointe du
  // mémo par son adresse `attachment://`, comme pour une synthèse.
  it("keeps attached images by attachment address in the reviewed memo", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      rawNoteId: "session-1",
      rawContent: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "image",
            attrs: { attachmentId: "capture 1.png", alt: "Tableau" },
          },
        ],
      }),
      rawContentFormat: "json",
      rawMarkdown: "![Tableau]()",
    });
    const openEditTab = vi.fn((requestId: string) => {
      expect(
        usePendingEditStore.getState().edits.get(requestId)?.currentContent,
      ).toContain("![Tableau](attachment://capture%201.png");
      usePendingEditStore.getState().resolveEdit(requestId, true);
    });
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-1",
      openEditTab,
    });

    await (editTool as any).execute(
      { content: "Remplacement" },
      { toolCallId: "request-1", messages: [] },
    );

    expect(openEditTab).toHaveBeenCalled();
    expect(
      mocks.persistChatSessionProposal.mock.calls[0][0].currentMarkdown,
    ).toContain("![Tableau](attachment://capture%201.png");
  });

  // Un mémo au format Markdown (hérité) est relu tel qu'enregistré, et non
  // par son instantané Markdown.
  it("reviews a Markdown memo body as stored", async () => {
    const rawContent =
      "Ordre du jour\n\n![Tableau](attachment://capture%201.png)";
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      rawNoteId: "session-1",
      rawContent,
      rawContentFormat: "markdown",
      rawMarkdown: "Ordre du jour\n\n![Tableau]()",
    });
    const openEditTab = vi.fn((requestId: string) => {
      expect(
        usePendingEditStore.getState().edits.get(requestId)?.currentContent,
      ).toBe(rawContent);
      usePendingEditStore.getState().resolveEdit(requestId, true);
    });
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-1",
      openEditTab,
    });

    await (editTool as any).execute(
      { content: "Remplacement" },
      { toolCallId: "request-1", messages: [] },
    );

    expect(openEditTab).toHaveBeenCalled();
    expect(
      mocks.persistChatSessionProposal.mock.calls[0][0].currentMarkdown,
    ).toBe(rawContent);
  });

  it("tells the model how to keep or remove an image", () => {
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-1",
      openEditTab: vi.fn(),
    });
    expect(editTool.description).toContain("copy its image line unchanged");
    expect(editTool.description).toContain("never invent an image address");
  });

  it("does not overwrite the memo when the review is declined", async () => {
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-1",
      openEditTab: (requestId) => {
        usePendingEditStore.getState().resolveEdit(requestId, false);
      },
    });

    await expect(
      (editTool as any).execute(
        { content: "Replacement" },
        { toolCallId: "request-1", messages: [] },
      ),
    ).resolves.toEqual({ status: "declined" });

    expect(mocks.persistChatSessionProposal).toHaveBeenCalled();
    expect(mocks.declineSessionProposal).toHaveBeenCalledWith("request-1");
    expect(mocks.applySessionProposal).not.toHaveBeenCalled();
  });

  it("targets the note from the triggering message instead of the active tab", async () => {
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-active",
      openEditTab: (requestId) => {
        usePendingEditStore.getState().resolveEdit(requestId, true);
      },
    });

    await expect(
      (editTool as any).execute(
        { content: "Replacement" },
        {
          toolCallId: "request-1",
          messages: [],
          context: { currentSessionId: "session-1" },
        },
      ),
    ).resolves.toEqual({ status: "applied" });

    expect(mocks.loadSessionContentSnapshot).toHaveBeenCalledWith("session-1");
    expect(mocks.persistChatSessionProposal).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: "session-1" }),
    );
  });

  it("does not fall back to the active tab when the message had no current note", async () => {
    const editTool = buildEditMemoTool({
      getSessionId: () => "session-active",
      openEditTab: vi.fn(),
    });

    await expect(
      (editTool as any).execute(
        { content: "Replacement" },
        {
          toolCallId: "request-1",
          messages: [],
          context: { currentSessionId: undefined },
        },
      ),
    ).resolves.toMatchObject({ status: "error" });

    expect(mocks.persistChatSessionProposal).not.toHaveBeenCalled();
  });
});
