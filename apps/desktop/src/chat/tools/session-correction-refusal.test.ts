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

const PARTIAL_MESSAGE =
  "Applied correction where matched, but a summary containing this text was not corrected: the correction would have damaged its images or links.";

const UNSUPPORTED_MESSAGE =
  "The summary contains this text, but it cannot be corrected automatically: its own content (an app or note link, an unclosed HTML comment before an image, or a reserved private use character) would be lost. Nothing was changed. Do not retry; ask the user to edit the summary by hand.";

// Synthèse à pastille d'application (issue 839) : non corrigeable par son
// propre contenu.
const LINKED_SUMMARY = note([
  {
    type: "paragraph",
    content: [
      { type: "text", text: "Voir chat " },
      {
        type: "appLink",
        attrs: {
          provider: "github",
          kind: "issue",
          url: "https://github.com/lumen-labs/atelier/issues/12",
          owner: "lumen-labs",
          repo: "atelier",
          number: 12,
        },
      },
    ],
  },
]);

function snapshot(memo = "") {
  return {
    sessionId: "session-1",
    title: "Planning",
    createdAt: "2026-07-10T09:00:00.000Z",
    event: null,
    eventId: null,
    rawMarkdown: "",
    enhancedNotes: [SUMMARY] as Array<ReturnType<typeof note>>,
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
      message: PARTIAL_MESSAGE,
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
      message: PARTIAL_MESSAGE,
      summaryChanges: [],
      transcriptChanges: [
        { transcriptId: "transcript-1", wordReplacements: 0 },
      ],
    });
    expect(
      mocks.applySessionContentCorrections.mock.calls[0]?.[0].summaries,
    ).toEqual([]);
  });

  it("says a summary was refused when another one is corrected", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot(),
      enhancedNotes: [SUMMARY, { ...note([paragraph("Voir")]), id: "note-2" }],
    });

    const result = await execute({
      target: "summary",
      oldText: "Voir",
      newText: "```\nVoir",
    });

    expect(result).toMatchObject({
      status: "partial",
      message: PARTIAL_MESSAGE,
      summaryChanges: [{ enhancedNoteId: "note-2", replacements: 1 }],
    });
  });

  // Une synthèse refusée par la correction, une autre par son propre contenu :
  // une autre forme de la correction peut encore passer dans la première, le
  // message invite donc à réessayer.
  it("asks to retry when only one of two refused summaries is unsupported", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot(),
      enhancedNotes: [
        SUMMARY,
        {
          ...note([
            paragraph("Code <!-- fin"),
            image({ attachmentId: "b.png", alt: "b", editorWidth: 40 }),
            paragraph("Voir"),
          ]),
          id: "note-2",
        },
      ],
    });

    const result = await execute({
      target: "summary",
      oldText: "Voir",
      newText: "```\nVoir",
    });

    expect(result).toMatchObject({
      status: "error",
      code: "summary_correction_refused",
    });
    expect(result.message).toContain("Retry with plain words only");
    expect(result.message).not.toContain("Do not retry");
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  // Refus dû à la note elle-même : aucune autre forme de la correction ne
  // passerait, le modèle ne doit pas réessayer.
  it("does not ask to retry when the summary itself cannot be corrected", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot(),
      enhancedNotes: [
        note([
          paragraph("Code <!-- fin"),
          image({ attachmentId: "a.png", alt: "a", editorWidth: 40 }),
          paragraph("Avec Lumen."),
        ]),
      ],
    });

    const result = await execute({
      target: "summary",
      oldText: "Lumen",
      newText: "Lumière",
    });

    expect(result).toEqual({
      status: "error",
      code: "summary_correction_refused",
      message: UNSUPPORTED_MESSAGE,
      sessionId: "session-1",
    });
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  // Pastille d'application ou lien de note (issue 839) : le texte est trouvé,
  // la réponse ne doit pas inviter à relire la note et réessayer à
  // l'identique.
  it("does not ask to retry when the summary carries an app link", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot(),
      enhancedNotes: [LINKED_SUMMARY],
    });

    const result = await execute({
      target: "summary",
      oldText: "chat",
      newText: "chien",
    });

    expect(result).toEqual({
      status: "error",
      code: "summary_correction_refused",
      message: UNSUPPORTED_MESSAGE,
      sessionId: "session-1",
    });
    expect(mocks.applySessionContentCorrections).not.toHaveBeenCalled();
  });

  it("says a summary with an app link was not corrected when the transcript is", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      ...snapshot("On a vu chat ensemble."),
      enhancedNotes: [LINKED_SUMMARY],
    });

    const result = await execute({ oldText: "chat", newText: "chien" });

    expect(result).toMatchObject({
      status: "partial",
      message: PARTIAL_MESSAGE,
      summaryChanges: [],
    });
  });
});
