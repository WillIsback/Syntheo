import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadSessionContentSnapshot: vi.fn(),
  moveSessionContents: vi.fn(),
  liveQueryExecute: vi.fn(),
  audioExist: vi.fn(),
  audioCopy: vi.fn(),
  catalogLocalSessionAudio: vi.fn(),
  deleteSessionAudio: vi.fn(),
  live: {
    sessionId: null as string | null,
    status: "inactive" as string,
    finalizingBySession: {} as Record<string, unknown>,
    batchTranscriptionPendingBySession: {} as Record<string, boolean>,
    postStopProcessingBySession: {} as Record<string, boolean>,
  },
}));

vi.mock("./content-queries", () => ({
  loadSessionContentSnapshot: mocks.loadSessionContentSnapshot,
}));

vi.mock("./attachments", () => ({
  catalogLocalSessionAudio: mocks.catalogLocalSessionAudio,
  deleteSessionAudio: mocks.deleteSessionAudio,
}));

vi.mock("@syntheo/plugin-session", () => ({
  commands: { moveSessionContents: mocks.moveSessionContents },
}));

vi.mock("~/db", () => ({
  liveQueryClient: {
    execute: mocks.liveQueryExecute,
  },
}));

vi.mock("@syntheo/plugin-fs-sync", () => ({
  commands: {
    audioExist: mocks.audioExist,
    audioCopy: mocks.audioCopy,
  },
}));

vi.mock("~/store/zustand/listener/instance", () => ({
  listenerStore: {
    getState: () => ({ live: mocks.live }),
  },
}));

import { json2md, type JSONContent, md2json } from "@syntheo/editor/markdown";

import { moveSessionContents } from "./move-contents";

function snapshot({
  sessionId,
  title,
  rawMarkdown = "",
  rawContent = "",
  transcripts = 0,
  summaries = 0,
}: {
  sessionId: string;
  title: string;
  rawMarkdown?: string;
  rawContent?: string;
  transcripts?: number;
  summaries?: number;
}) {
  return {
    sessionId,
    ownerUserId: "user-1",
    title,
    createdAt: "2026-08-19T12:00:00.000Z",
    event: null,
    eventId: null,
    rawNoteId: sessionId,
    rawTemplateId: "",
    rawContent,
    rawContentFormat: "prosemirror_json",
    rawMarkdown,
    enhancedNotes: Array.from({ length: summaries }, (_, index) => ({
      id: `summary-${index}`,
      title: "Summary",
      markdown: "Notes",
      content: "{}",
      contentFormat: "prosemirror_json",
      templateId: "",
      position: index,
    })),
    transcripts: Array.from({ length: transcripts }, (_, index) => ({
      id: `transcript-${index}`,
      started_at: 0,
      ended_at: 1000,
      memo: "hello",
      wordsJson: "[]",
      speakerHintsJson: "[]",
      words: [],
      speaker_hints: [],
    })),
    participants: [],
  };
}

describe("moveSessionContents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.live.sessionId = null;
    mocks.live.status = "inactive";
    mocks.live.finalizingBySession = {};
    mocks.live.batchTranscriptionPendingBySession = {};
    mocks.live.postStopProcessingBySession = {};
    mocks.moveSessionContents.mockResolvedValue({ status: "ok", data: null });
    mocks.liveQueryExecute.mockResolvedValue([{ action_item_count: 2 }]);
    mocks.audioExist.mockImplementation(async (sessionId: string) => ({
      status: "ok",
      data: sessionId === "source",
    }));
    mocks.audioCopy.mockResolvedValue({ status: "ok", data: true });
    mocks.catalogLocalSessionAudio.mockResolvedValue(undefined);
    mocks.deleteSessionAudio.mockResolvedValue(true);
    mocks.loadSessionContentSnapshot.mockImplementation(
      async (sessionId: string) => {
        if (sessionId === "source") {
          return snapshot({
            sessionId: "source",
            title: "Standup",
            rawMarkdown: "Wrong place",
            rawContent: '{"type":"doc"}',
            transcripts: 1,
            summaries: 1,
          });
        }
        if (sessionId === "target") {
          return snapshot({
            sessionId: "target",
            title: "Board",
          });
        }
        return null;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("moves recording, transcript, summary, notes, and action items", async () => {
    await expect(
      moveSessionContents({
        sourceSessionId: "source",
        targetSessionId: "target",
      }),
    ).resolves.toEqual({
      status: "moved",
      sourceMeetingId: "source",
      targetMeetingId: "target",
      sourceTitle: "Standup",
      targetTitle: "Board",
      moved: {
        recording: true,
        transcripts: 1,
        summaries: 1,
        notes: true,
        actionItems: 2,
      },
    });

    expect(mocks.audioCopy).toHaveBeenCalledWith("source", "target");
    expect(mocks.catalogLocalSessionAudio).toHaveBeenCalledWith("target");
    expect(mocks.deleteSessionAudio).toHaveBeenCalledWith(
      "source",
      expect.any(Function),
    );
  });

  it("refuses to overwrite a target that already has a transcript", async () => {
    mocks.audioExist.mockResolvedValue({ status: "ok", data: false });
    mocks.loadSessionContentSnapshot.mockImplementation(
      async (sessionId: string) => {
        if (sessionId === "source") {
          return snapshot({
            sessionId: "source",
            title: "Standup",
            transcripts: 1,
          });
        }
        return snapshot({
          sessionId: "target",
          title: "Board",
          transcripts: 1,
        });
      },
    );

    await expect(
      moveSessionContents({
        sourceSessionId: "source",
        targetSessionId: "target",
      }),
    ).resolves.toMatchObject({
      status: "error",
      message: expect.stringContaining("already has a recording or transcript"),
    });
    expect(mocks.audioCopy).not.toHaveBeenCalled();
    expect(mocks.moveSessionContents).not.toHaveBeenCalled();
  });

  it("refuses while either meeting is still recording", async () => {
    mocks.live.sessionId = "source";
    mocks.live.status = "active";

    await expect(
      moveSessionContents({
        sourceSessionId: "source",
        targetSessionId: "target",
      }),
    ).resolves.toMatchObject({
      status: "error",
      message: expect.stringContaining("recording and transcription finish"),
    });
    expect(mocks.audioCopy).not.toHaveBeenCalled();
  });

  it("rolls back a copied recording if the database write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.moveSessionContents.mockResolvedValue({
      status: "error",
      error: "busy",
    });

    await expect(
      moveSessionContents({
        sourceSessionId: "source",
        targetSessionId: "target",
      }),
    ).resolves.toMatchObject({
      status: "error",
      message: "The move could not be completed. Nothing was changed.",
    });
    expect(mocks.deleteSessionAudio).toHaveBeenCalledWith(
      "target",
      expect.any(Function),
    );
  });
});

// Fusion des notes quand la cible a déjà des notes : une pastille
// d'application ou un lien de note ne doit pas être aplati en Markdown, ce qui
// perdrait ses attributs (issue 839).
describe("moveSessionContents note merge", () => {
  function paragraph(text: string): JSONContent {
    return { type: "paragraph", content: [{ type: "text", text }] };
  }

  const appLink: JSONContent = {
    type: "appLink",
    attrs: {
      provider: "github",
      kind: "issue",
      url: "https://github.com/lumen-labs/atelier/issues/12",
      owner: "lumen-labs",
      repo: "atelier",
      number: 12,
    },
  };
  const session: JSONContent = {
    type: "session",
    attrs: { sessionId: "s2", status: "done", checked: null },
    content: [paragraph("Revue du jeudi")],
  };

  function editorNote(sessionId: string, content: JSONContent[]) {
    const doc = { type: "doc", content };
    return snapshot({
      sessionId,
      title: sessionId,
      rawContent: JSON.stringify(doc),
      rawMarkdown: json2md(doc),
    });
  }

  async function mergedTarget(
    source: ReturnType<typeof snapshot>,
    target: ReturnType<typeof snapshot>,
  ): Promise<{ next: JSONContent; empty: string | null }> {
    mocks.audioExist.mockResolvedValue({ status: "ok", data: false });
    mocks.liveQueryExecute.mockResolvedValue([{ action_item_count: 0 }]);
    mocks.loadSessionContentSnapshot.mockImplementation(
      async (sessionId: string) => (sessionId === "source" ? source : target),
    );
    mocks.moveSessionContents.mockResolvedValue({ status: "ok", data: null });

    await expect(
      moveSessionContents({
        sourceSessionId: "source",
        targetSessionId: "target",
      }),
    ).resolves.toMatchObject({ status: "moved" });
    const args = mocks.moveSessionContents.mock.calls[0]?.[0] as {
      next_target_note: string;
      empty_source_note: string | null;
    };
    return {
      next: JSON.parse(args.next_target_note) as JSONContent,
      empty: args.empty_source_note,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a session node of the source note", async () => {
    const { next, empty } = await mergedTarget(
      editorNote("source", [paragraph("Lundi"), session]),
      editorNote("target", [paragraph("Ordre du jour")]),
    );

    expect(next).toEqual({
      type: "doc",
      content: [paragraph("Ordre du jour"), paragraph("Lundi"), session],
    });
    expect(empty).not.toBeNull();
  });

  it("keeps an appLink node of the target note", async () => {
    const target = [
      {
        type: "paragraph",
        content: [{ type: "text", text: "Voir " }, appLink],
      },
    ];
    const { next } = await mergedTarget(
      editorNote("source", [paragraph("Lundi")]),
      editorNote("target", target),
    );

    expect(next).toEqual({
      type: "doc",
      content: [...target, paragraph("Lundi")],
    });
  });

  it("still merges notes without those nodes as Markdown", async () => {
    const source = editorNote("source", [
      { type: "bulletList", content: [] },
      paragraph("Lundi"),
    ]);
    const target = editorNote("target", [paragraph("Ordre du jour")]);
    const { next } = await mergedTarget(source, target);

    expect(next).toEqual(
      md2json(
        [target.rawMarkdown.trim(), source.rawMarkdown.trim()].join("\n\n"),
      ),
    );
  });
});
