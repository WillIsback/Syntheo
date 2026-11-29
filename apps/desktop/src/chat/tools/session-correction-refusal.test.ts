import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applySessionContentCorrections: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
}));

vi.mock("~/session/content-mutations", () => ({
  applySessionContentCorrections: mocks.applySessionContentCorrections,
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("~/settings/queries", () => ({ updateSettingValue: vi.fn() }));

import { usePendingToolApprovalStore } from "./pending-tool-approval-store";
import { buildApplySessionCorrectionTool } from "./session-correction";
import { image, note, paragraph } from "./session-correction-test-helpers";

// Correction refusée pour garder les images d'une synthèse (issue 800) : la
// réponse de l'outil la distingue d'un texte introuvable, pour que le modèle
// ne relise pas la note et ne renvoie pas la même correction.

const SUMMARY = note([
  paragraph("Voir chat"),
  image({ attachmentId: "a.png", alt: "chat", editorWidth: 40 }),
]);

function snapshot(memo = "") {
  return {
    sessionId: "session-1",
    title: "Planning",
    createdAt: "2026-07-10T09:00:00.000Z",
    event: null,
    eventId: null,
    rawMarkdown: "",
    enhancedNotes: [SUMMARY],
    transcripts: memo
      ? [
          {
            id: "transcript-1",
            started_at: 0,
            ended_at: 400,
            memo,
            wordsJson: "[]",
            words: [],
            speaker_hints: [],
          },
        ]
      : [],
    participants: [],
  };
}

function execute(params: Record<string, unknown>) {
  const built = buildApplySessionCorrectionTool({
    getSessionId: () => "session-1",
    getEnhancedNoteId: () => undefined,
  }) as any;
  return built.execute(params, { toolCallId: "call-1" });
}

describe("session correction refused for the summary images", () => {
  let stop: (() => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.applySessionContentCorrections.mockResolvedValue(undefined);
    stop = usePendingToolApprovalStore.subscribe((state) => {
      for (const approval of state.approvals.values()) {
        queueMicrotask(() =>
          usePendingToolApprovalStore
            .getState()
            .resolveApproval(approval.requestId, {
              approved: true,
              addDictionaryTerms: false,
            }),
        );
      }
    });
  });

  afterEach(() => {
    stop?.();
    usePendingToolApprovalStore.setState({ approvals: new Map() });
  });

  it("answers with a refusal, not a missing text, and writes nothing", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(snapshot());

    const result = await execute({
      target: "summary",
      oldText: "Voir",
      newText: "```\nVoir",
    });

    expect(result).toEqual({
      status: "error",
      code: "summary_correction_refused",
      message:
        "The summary contains this text, but the correction was refused: it would lose, move or copy an image of the summary, or write an image address into its text. Nothing was changed. Retry with plain words only, without Markdown syntax, indentation or code fences.",
      sessionId: "session-1",
    });
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  it("still answers not found when the text is absent", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(snapshot());

    const result = await execute({
      target: "summary",
      oldText: "Orbis",
      newText: "Orbys",
    });

    expect(result).toMatchObject({ status: "not_found" });
  });

  it("answers partial when the title is corrected but the body is refused", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot(),
      title: "Voir le planning",
    });

    const result = await execute({
      target: "summary",
      oldText: "Voir",
      newText: "```\nVoir",
    });

    expect(result).toMatchObject({
      status: "partial",
      message:
        "Applied correction where matched, but the summary was not corrected: the correction would have damaged its images.",
      summaryChanges: [],
    });
    expect(result.titleChange).toBeTruthy();
  });

  it("says the summary was refused when the transcript is corrected", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue(
      snapshot("On a vu chat ensemble."),
    );

    const result = await execute({ oldText: "chat", newText: "chat]x" });

    expect(result).toMatchObject({
      status: "partial",
      message:
        "Applied correction where matched, but the summary was not corrected: the correction would have damaged its images.",
      summaryChanges: [],
      transcriptChanges: [
        { transcriptId: "transcript-1", wordReplacements: 0 },
      ],
    });
    expect(
      mocks.applySessionContentCorrections.mock.calls[0]?.[0].summaries,
    ).toEqual([]);
  });
});
