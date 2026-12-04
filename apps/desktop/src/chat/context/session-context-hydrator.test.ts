import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  formatMeetingChatRecordsAsMarkdown: vi.fn(),
  loadMeetingChatRecords: vi.fn(),
  loadSessionContentSnapshot: vi.fn(),
  renderSessionTranscript: vi.fn(),
  getSessionMode: vi.fn(),
}));

vi.mock("~/session/content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: { renderSessionTranscript: mocks.renderSessionTranscript },
}));

vi.mock("~/store/zustand/listener/instance", () => ({
  listenerStore: {
    getState: () => ({ getSessionMode: mocks.getSessionMode }),
  },
}));

vi.mock("~/stt/meeting-chat-records", () => ({
  formatMeetingChatRecordsAsMarkdown: mocks.formatMeetingChatRecordsAsMarkdown,
  loadMeetingChatRecords: mocks.loadMeetingChatRecords,
}));

import { hydrateSessionContext } from "./session-context-hydrator";

const PIXEL = `data:image/png;base64,iVBORw0KGgo${"AAAA".repeat(200)}=`;

describe("session chat context hydration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSessionMode.mockReturnValue("inactive");
    mocks.renderSessionTranscript.mockResolvedValue({
      status: "ok",
      data: {
        segments: [
          {
            speaker_label: "SQLite Person",
            text: "Transcript text",
            start_ms: 4_000,
          },
        ],
        started_at: 100,
        ended_at: 200,
      },
    });
    mocks.loadMeetingChatRecords.mockResolvedValue([
      { text: "Review the rollout plan" },
    ]);
    mocks.formatMeetingChatRecordsAsMarkdown.mockReturnValue(
      "- Slack · 10:42 AM · Ada · received\n  Review the rollout plan",
    );
    mocks.loadSessionContentSnapshot.mockResolvedValue({
      sessionId: "session-1",
      title: "Planning",
      createdAt: "2026-07-10T09:00:00.000Z",
      rawMarkdown: "Raw note",
      enhancedNotes: [
        {
          id: "summary-1",
          title: "First",
          markdown: "First",
          position: 1,
        },
        {
          id: "summary-2",
          title: "Later",
          markdown: "Second",
          position: 2,
        },
      ],
      transcripts: [
        {
          id: "transcript-1",
          started_at: 100,
          ended_at: 200,
          memo: "",
          words: [
            {
              id: "word-1",
              text: "Transcript text",
              start_ms: 0,
              end_ms: 100,
            },
          ],
          speaker_hints: [],
        },
      ],
      participants: [
        {
          humanId: "human-1",
          name: "SQLite Person",
          jobTitle: "Engineer",
        },
      ],
    });
  });

  it("hydrates note and speaker context from the canonical snapshot", async () => {
    await expect(hydrateSessionContext("session-1", "user-1")).resolves.toEqual(
      {
        sessionId: "session-1",
        title: "Planning",
        date: "2026-07-10T09:00:00.000Z",
        rawContent: "Raw note",
        enhancedContent: "First\n\n---\n\nSecond",
        meetingChat:
          "- Slack · 10:42 AM · Ada · received\n  Review the rollout plan",
        transcript: {
          segments: [
            {
              speaker: "SQLite Person",
              text: "Transcript text",
              startMs: 4_000,
            },
          ],
          startedAt: 100,
          endedAt: 200,
          nowMs: null,
        },
        participants: [{ name: "SQLite Person", jobTitle: "Engineer" }],
        event: null,
      },
    );
  });

  it("marks the current recording time while the session is recording", async () => {
    vi.useFakeTimers({ now: 100 + 6 * 60_000 });
    mocks.getSessionMode.mockReturnValue("active");

    const result = await hydrateSessionContext("session-1", "user-1");

    vi.useRealTimers();
    expect(result?.transcript?.nowMs).toBe(6 * 60_000);
  });

  it("returns a null transcript when Rust has no renderable transcript", async () => {
    mocks.renderSessionTranscript.mockResolvedValue({
      status: "ok",
      data: null,
    });

    const result = await hydrateSessionContext("session-1", "user-1");

    expect(result?.transcript).toBeNull();
  });

  // Issue 800 : le contexte hydraté montre l'adresse `attachment://<nom du
  // fichier>` d'une image jointe, que le chat peut recopier ; une image
  // `data:` sans pièce jointe, écrite en ligne et fermée, n'y laisse que son
  // texte alternatif (l'outil get_meeting reste une exception connue).
  it("shows attached images by address and data images by alt text only", async () => {
    const body = JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
        {
          type: "image",
          attrs: {
            attachmentId: "capture 1.png",
            alt: "Tableau",
            editorWidth: 60,
          },
        },
        { type: "image", attrs: { src: PIXEL, alt: "Pixel collé" } },
      ],
    });
    mocks.loadSessionContentSnapshot.mockResolvedValueOnce({
      sessionId: "session-1",
      title: "Planning",
      createdAt: "2026-07-10T09:00:00.000Z",
      rawContent: body,
      rawContentFormat: "json",
      rawMarkdown: `Avant\n\n![Tableau]( "char-editor-width=60")\n\n![Pixel collé](${PIXEL})`,
      enhancedNotes: [
        {
          id: "summary-1",
          title: "Synthèse",
          content: body,
          contentFormat: "json",
          markdown: `Avant\n\n![Tableau]( "char-editor-width=60")\n\n![Pixel collé](${PIXEL})`,
          position: 1,
        },
      ],
      participants: [],
    });

    const result = await hydrateSessionContext("session-1", "user-1");

    for (const content of [result?.enhancedContent, result?.rawContent]) {
      expect(content).toContain(
        '![Tableau](attachment://capture%201.png "char-editor-width=60")',
      );
      expect(content).toContain("Pixel collé");
      expect(content).not.toContain("data:");
      expect(content).not.toContain("base64");
      expect(content).not.toContain("iVBORw0KGgo");
    }
  });

  it("drops data images from a legacy Markdown memo", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValueOnce({
      sessionId: "session-1",
      title: "Planning",
      createdAt: "2026-07-10T09:00:00.000Z",
      rawContent: `Avant ![Pixel](<${PIXEL}> "char-editor-width=40") après`,
      rawContentFormat: "markdown",
      rawMarkdown: `Avant ![Pixel](<${PIXEL}> "char-editor-width=40") après`,
      enhancedNotes: [],
      participants: [],
    });

    const result = await hydrateSessionContext("session-1", "user-1");

    expect(result?.rawContent).toBe("Avant Pixel après");
  });

  it("returns null when the canonical session is unavailable", async () => {
    mocks.loadSessionContentSnapshot.mockResolvedValueOnce(null);

    await expect(
      hydrateSessionContext("session-missing", "user-1"),
    ).resolves.toBeNull();
  });
});
