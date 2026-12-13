import { cleanup, render, screen } from "@testing-library/react";
import { createRef, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Transcript } from "./index";

import { formatInterruptions } from "~/stt/interruptions";

const { useIncompleteCaptureMock } = vi.hoisted(() => ({
  useIncompleteCaptureMock: vi.fn(),
}));
vi.mock("~/stt/capture-result", () => ({
  useIncompleteCapture: useIncompleteCaptureMock,
}));

const { useListenerMock, useSessionTranscriptMetadataMock } = vi.hoisted(
  () => ({
    useListenerMock: vi.fn(),
    useSessionTranscriptMetadataMock: vi.fn(),
  }),
);

vi.mock("~/stt/queries", () => ({
  useSessionTranscriptMetadata: useSessionTranscriptMetadataMock,
}));

vi.mock("~/stt/contexts", () => ({
  useListener: useListenerMock,
  useListenerStore: () => ({
    getState: () => useListenerMock((state: unknown) => state),
    subscribe: () => () => {},
  }),
}));

vi.mock("./screens/batch", () => ({
  BatchState: () => <div data-testid="batch-state" />,
}));

vi.mock("./screens/empty", () => ({
  TranscriptEmptyState: ({
    onUploadAudio,
    onUploadTranscript,
  }: {
    onUploadAudio?: () => void;
    onUploadTranscript?: () => void;
  }) => (
    <div
      data-testid="empty-state"
      data-upload-audio={String(!!onUploadAudio)}
      data-upload-transcript={String(!!onUploadTranscript)}
    />
  ),
}));

vi.mock("./screens/listening", () => ({
  TranscriptListeningState: ({ status }: { status: string }) => (
    <div data-testid="listening-state">{status}</div>
  ),
}));

vi.mock("./renderer", () => ({
  TranscriptViewer: ({
    captureGeneration,
    editMode,
    footer,
  }: {
    captureGeneration: number;
    editMode?: boolean;
    footer?: ReactNode;
  }) => (
    <div
      data-testid="transcript-viewer"
      data-capture-generation={captureGeneration}
      data-edit-mode={String(editMode ?? false)}
    >
      <div data-testid="latest-transcript-line" />
      {footer}
    </div>
  ),
}));

vi.mock("./screens/interrupted", () => ({
  LiveTranscriptInterruptedNotice: () => (
    <p data-testid="live-transcript-paused" />
  ),
  LiveTranscriptStatusNotice: ({ interrupted }: { interrupted: boolean }) =>
    interrupted ? <p data-testid="live-transcript-paused" /> : null,
}));

vi.mock("~/stt/useUploadFile", () => ({
  useUploadFile: vi.fn(() => ({
    uploadAudio: vi.fn(),
    uploadTranscript: vi.fn(),
    processFile: vi.fn(),
  })),
}));

describe("Transcript", () => {
  const sessionId = "session-1";
  const transcriptId = "transcript-1";

  let listenerState: {
    getSessionMode: (id: string) => "inactive" | "active" | "finalizing";
    batch: Record<string, { error?: string | null }>;
    live: {
      captureGenerationCounter: number;
      captureGenerationBySession: Record<string, number>;
      status: "active" | "inactive";
      sessionId: string | null;
      degraded: { type: "connection_timeout" } | null;
      transcriptionStalled: boolean;
      requestedLiveTranscription: boolean;
      liveTranscriptionActive: boolean;
      pause: {
        sessionId: string;
        elapsedSeconds: number;
        phase: "paused";
      } | null;
    };
    liveSegments: unknown[];
    partialWordsByChannel: Record<number, unknown[]>;
    partialHintsByChannel: Record<number, unknown[]>;
  };
  let transcripts: Array<{ id: string; hasWords: boolean }>;

  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    useIncompleteCaptureMock.mockReturnValue(null);
    transcripts = [{ id: transcriptId, hasWords: false }];

    listenerState = {
      getSessionMode: () => "active",
      batch: {},
      live: {
        captureGenerationCounter: 2,
        captureGenerationBySession: {
          [sessionId]: 1,
          "session-2": 2,
        },
        status: "active",
        sessionId,
        degraded: null,
        transcriptionStalled: false,
        requestedLiveTranscription: true,
        liveTranscriptionActive: true,
        pause: null,
      },
      liveSegments: [],
      partialWordsByChannel: {},
      partialHintsByChannel: {},
    };

    useSessionTranscriptMetadataMock.mockImplementation(() => transcripts);
    useListenerMock.mockImplementation((selector) => selector(listenerState));
  });

  // Issue 969 : en pause, aucune capture n'est ouverte et l'écran vide
  // s'affiche ; il ne doit pas proposer d'import tant que l'écoute n'est pas
  // terminée.
  it.each([
    ["after the listening ended", null, "true"],
    [
      "while the listening is paused",
      { sessionId: "session-1", elapsedSeconds: 42, phase: "paused" as const },
      "false",
    ],
  ])("offers imports on the empty screen only %s", (_label, pause, offered) => {
    transcripts = [];
    listenerState.getSessionMode = () => "inactive";
    listenerState.live.status = "inactive";
    listenerState.live.sessionId = null;
    listenerState.live.pause = pause;

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    const empty = screen.getByTestId("empty-state");
    expect(empty.dataset.uploadAudio).toBe(offered);
    expect(empty.dataset.uploadTranscript).toBe(offered);
  });

  // Issue 975 : après suppression du seul segment, la ligne de transcription
  // reste sans mot écrit. L'écran vide s'affiche, sans import tant que cette
  // ligne existe (comme le menu •••).
  it("shows the empty screen without imports when a transcript has no word left", () => {
    transcripts = [{ id: transcriptId, hasWords: false }];
    listenerState.getSessionMode = () => "inactive";
    listenerState.live.status = "inactive";
    listenerState.live.sessionId = null;

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    const empty = screen.getByTestId("empty-state");
    expect(empty.dataset.uploadAudio).toBe("false");
    expect(empty.dataset.uploadTranscript).toBe("false");
  });

  it("switches to transcript viewer after transcript words persist", () => {
    const scrollRef = createRef<HTMLDivElement>();
    const view = render(
      <Transcript sessionId={sessionId} scrollRef={scrollRef} />,
    );

    expect(screen.getByTestId("listening-state").textContent).toBe("listening");

    transcripts = [{ id: transcriptId, hasWords: true }];

    view.rerender(<Transcript sessionId={sessionId} scrollRef={scrollRef} />);

    expect(
      screen
        .getByTestId("transcript-viewer")
        .getAttribute("data-capture-generation"),
    ).toBe("1");
  });

  it("marks the live transcript gap while live transcription is interrupted", () => {
    transcripts = [{ id: transcriptId, hasWords: true }];
    listenerState = {
      ...listenerState,
      live: { ...listenerState.live, degraded: { type: "connection_timeout" } },
    };

    const view = render(
      <Transcript sessionId={sessionId} scrollRef={createRef()} />,
    );

    const notice = screen.getByTestId("live-transcript-paused");
    expect(notice.parentElement).toBe(screen.getByTestId("transcript-viewer"));
    expect(notice.previousElementSibling).toBe(
      screen.getByTestId("latest-transcript-line"),
    );

    listenerState = {
      ...listenerState,
      live: { ...listenerState.live, degraded: null },
    };
    view.rerender(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.queryByTestId("live-transcript-paused")).toBeNull();
  });

  it("shows the interruption before any live transcript arrives", () => {
    listenerState = {
      ...listenerState,
      live: { ...listenerState.live, transcriptionStalled: true },
    };

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.queryByTestId("listening-state")).toBeNull();
    expect(screen.getByTestId("batch-state")).not.toBeNull();
  });

  it("keeps existing transcript content unobstructed while finalizing", () => {
    listenerState = {
      ...listenerState,
      getSessionMode: () => "finalizing",
    };
    transcripts = [{ id: transcriptId, hasWords: true }];

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.queryByText("Finalizing transcription…")).toBeNull();
    expect(screen.getByTestId("transcript-viewer")).not.toBeNull();
  });

  it("shows recording state for record-only capture sessions", () => {
    listenerState = {
      ...listenerState,
      live: {
        ...listenerState.live,
        requestedLiveTranscription: false,
        liveTranscriptionActive: false,
      },
    };

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.queryByTestId("listening-state")).toBeNull();
    expect(screen.getByTestId("batch-state")).not.toBeNull();
  });

  it("keeps the transcript visible when the live provider disconnects", () => {
    listenerState = {
      ...listenerState,
      live: { ...listenerState.live, liveTranscriptionActive: false },
    };
    transcripts = [{ id: transcriptId, hasWords: true }];

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.getByTestId("transcript-viewer")).not.toBeNull();
    expect(screen.queryByTestId("batch-state")).toBeNull();
  });

  it("keeps batch status for record-only capture with an earlier transcript", () => {
    listenerState = {
      ...listenerState,
      live: {
        ...listenerState.live,
        requestedLiveTranscription: false,
        liveTranscriptionActive: false,
      },
    };
    transcripts = [{ id: transcriptId, hasWords: true }];

    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);

    expect(screen.getByTestId("batch-state")).not.toBeNull();
  });

  it("renders finalized transcripts in the requested edit mode", () => {
    listenerState = {
      ...listenerState,
      getSessionMode: () => "inactive",
    };
    transcripts = [{ id: transcriptId, hasWords: true }];

    const view = render(
      <Transcript
        sessionId={sessionId}
        scrollRef={createRef()}
        editMode={false}
      />,
    );

    expect(
      screen.getByTestId("transcript-viewer").getAttribute("data-edit-mode"),
    ).toBe("false");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();

    view.rerender(
      <Transcript sessionId={sessionId} scrollRef={createRef()} editMode />,
    );

    expect(
      screen.getByTestId("transcript-viewer").getAttribute("data-edit-mode"),
    ).toBe("true");
  });
  it("keeps the incomplete message visible after recording", () => {
    listenerState.getSessionMode = () => "inactive";
    transcripts = [{ id: transcriptId, hasWords: true }];
    useIncompleteCaptureMock.mockReturnValue({ audioDeleted: true });
    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);
    expect(screen.getByTestId("transcript-viewer")).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe(
      "This transcription is incomplete.",
    );
  });
  it("incomplete_capture_banner_lists_dated_gaps", () => {
    listenerState.getSessionMode = () => "inactive";
    transcripts = [{ id: transcriptId, hasWords: true }];
    const interruptions = [
      {
        startedAt: Date.UTC(2026, 9, 25, 13, 32),
        endedAt: Date.UTC(2026, 9, 25, 13, 35),
      },
      {
        startedAt: Date.UTC(2026, 9, 25, 14, 1),
        endedAt: Date.UTC(2026, 9, 25, 14, 2),
      },
    ];
    useIncompleteCaptureMock.mockReturnValue({ interruptions });
    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);
    const banner = screen.getByRole("status").textContent ?? "";
    expect(banner).toContain(formatInterruptions(interruptions));
    expect(banner).not.toMatch(/audio|Re-transcribe/i);
  });

  it("keeps the interruption banner out of the transcript's height", () => {
    listenerState.getSessionMode = () => "inactive";
    transcripts = [{ id: transcriptId, hasWords: true }];
    useIncompleteCaptureMock.mockReturnValue({
      interruptions: [
        {
          startedAt: Date.UTC(2026, 10, 8, 18, 49, 19),
          endedAt: Date.UTC(2026, 10, 8, 18, 49, 20),
        },
      ],
    });
    render(<Transcript sessionId={sessionId} scrollRef={createRef()} />);
    const banner = screen.getByRole("status");
    const viewer = screen.getByTestId("transcript-viewer");
    const screenArea = viewer.closest("[data-transcript-screen]");
    // Le bandeau ne rétrécit pas et la vue prend la hauteur restante : elle
    // ne déborde plus sous le bord et aucune ligne n'est masquée (issue 434).
    expect(banner.className).toMatch(/\bshrink-0\b/);
    expect(screenArea).not.toBeNull();
    expect(screenArea!.className).toMatch(/\bmin-h-0\b/);
    expect(screenArea!.className).toMatch(/\bflex-1\b/);
    expect(screenArea!.contains(banner)).toBe(false);
    expect(banner.parentElement).toBe(screenArea!.parentElement);
  });
});
