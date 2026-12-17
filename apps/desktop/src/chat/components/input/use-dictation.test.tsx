import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  cancelRecording: vi.fn(),
  getCaptureState: vi.fn(),
  runBatch: vi.fn(),
  startRecording: vi.fn(),
  stopRecording: vi.fn(),
  toastError: vi.fn(),
  toastWarning: vi.fn(),
  toastInfo: vi.fn(),
  onDevice: false,
  serverKeyMissing: false,
  useRunBatch: vi.fn(),
  connection: {
    provider: "openai",
    model: "whisper-1",
  } as { provider: string; model: string } | null,
}));

vi.mock("@syntheo/plugin-dictation", () => ({
  commands: {
    cancelRecording: mocks.cancelRecording,
    startRecording: mocks.startRecording,
    stopRecording: mocks.stopRecording,
  },
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    getCaptureState: mocks.getCaptureState,
  },
}));

vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: {
    error: mocks.toastError,
    warning: mocks.toastWarning,
    info: mocks.toastInfo,
  },
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) =>
    key === "stt_on_device" ? mocks.onDevice : "Built-in Microphone",
}));

vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({
    conn: mocks.connection,
    serverConn: mocks.connection,
    serverKeyMissing: mocks.serverKeyMissing,
  }),
}));

vi.mock("~/stt/useRunBatch", () => ({
  useRunBatch: (sessionId: string) => {
    mocks.useRunBatch(sessionId);
    return mocks.runBatch;
  },
}));

import type { ChatEditorHandle } from "@syntheo/editor/chat";

import { useDictation } from "./use-dictation";

import { useTabs } from "~/store/zustand/tabs";
import { resetDictationServerNoticeForTests } from "~/stt/dictation-server-notice";

describe("useDictation", () => {
  beforeEach(async () => {
    cleanup();
    await Promise.resolve();
    vi.useRealTimers();
    vi.clearAllMocks();
    mocks.connection = { provider: "openai", model: "whisper-1" };
    mocks.onDevice = false;
    mocks.serverKeyMissing = false;
    resetDictationServerNoticeForTests();
    useTabs.setState({ chatMode: "FloatingOpen" });
    mocks.getCaptureState.mockResolvedValue({
      status: "ok",
      data: "inactive",
    });
    mocks.startRecording.mockResolvedValue({ status: "ok", data: null });
    mocks.stopRecording.mockResolvedValue({
      status: "ok",
      data: { audioBase64: "AAAA", durationMs: 1_200 },
    });
    mocks.cancelRecording.mockResolvedValue({ status: "ok", data: null });
    mocks.runBatch.mockImplementation(async (_filePath, options) => {
      options.handlePersist([
        {
          text: " Hello",
          start_ms: 0,
          end_ms: 500,
          channel: 0,
        },
        {
          text: " world.",
          start_ms: 500,
          end_ms: 1_000,
          channel: 0,
        },
      ]);
    });
  });

  it("records, transcribes and inserts without a temporary file", async () => {
    const editor = {
      focus: vi.fn(() => true),
      insertText: vi.fn(),
    } as unknown as ChatEditorHandle;
    const editorRef = { current: editor };
    const { result } = renderHook(() => useDictation({ editorRef }));

    expect(mocks.useRunBatch).toHaveBeenCalledWith(
      expect.stringMatching(/^chat-dictation-/u),
    );
    expect(mocks.useRunBatch).not.toHaveBeenCalledWith("chat-1");

    await act(async () => {
      await result.current.start();
    });
    expect(result.current.phase).toBe("recording");
    expect(mocks.startRecording).toHaveBeenCalledWith(
      "Built-in Microphone",
      mocks.useRunBatch.mock.calls[0][0],
    );

    await act(async () => {
      await result.current.stop();
    });

    expect(mocks.runBatch).toHaveBeenCalledWith(
      "",
      expect.objectContaining({
        audio: { data_base64: "AAAA", file_name: "dictation.wav" },
        deferAudioFinalization: true,
        notifyOnCompletion: false,
        numSpeakers: 1,
      }),
    );
    expect(editor.insertText).toHaveBeenCalledWith("Hello world.");
    expect(result.current.phase).toBe("idle");
  });

  // Story 12 : « Sur ce poste » ne transcrit pas la dictée, qui reste sur le
  // serveur ; on le dit à la première dictée de chaque lancement.
  it("tells once that chat dictation goes through the server when this computer transcribes", async () => {
    mocks.onDevice = true;
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      await result.current.stop();
    });
    await act(async () => {
      await result.current.start();
    });

    expect(mocks.startRecording).toHaveBeenCalledTimes(2);
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "Transcription on this computer is on, but dictation still goes through your server.",
      { id: "dictation-uses-server", duration: 8000 },
    );
  });

  it("says nothing about the server when this computer does not transcribe", async () => {
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));
    await act(async () => {
      await result.current.start();
    });
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it("explains that a live-only model can't take chat voice input", async () => {
    mocks.connection = {
      provider: "nvidia",
      model: "nemotron-3.5-asr-streaming-0.6b",
    };
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });

    expect(mocks.startRecording).not.toHaveBeenCalled();
    expect(result.current.phase).toBe("idle");
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Voice input is unavailable",
      expect.objectContaining({
        description:
          "This model only transcribes live: voice input in the chat requires a batch transcription model.",
      }),
    );
  });

  // Issue 943 : serveur sans clé que la sonde voit refuser. Le micro ne
  // s'ouvre pas, rien ne part ; le toast mène à la clé.
  it("asks for the missing server key before any voice input", async () => {
    mocks.connection = null;
    mocks.serverKeyMissing = true;
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });

    expect(mocks.startRecording).not.toHaveBeenCalled();
    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Voice input is unavailable",
      expect.objectContaining({
        description:
          "The transcription server needs a key. Enter it to transcribe.",
        action: expect.objectContaining({ label: "Enter the key" }),
      }),
    );
  });

  it("does not compete with an active meeting recording", async () => {
    mocks.getCaptureState.mockResolvedValue({
      status: "ok",
      data: "active",
    });
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });

    expect(mocks.startRecording).not.toHaveBeenCalled();
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      "Voice input is unavailable while Syntheo is recording a meeting.",
    );
  });

  it("stops and transcribes at the recording time limit", async () => {
    vi.useFakeTimers();
    const editor = {
      focus: vi.fn(() => true),
      insertText: vi.fn(),
    } as unknown as ChatEditorHandle;
    const editorRef = { current: editor };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60 * 1_000);
    });

    expect(mocks.stopRecording).toHaveBeenCalledOnce();
    expect(mocks.runBatch).toHaveBeenCalledOnce();
    expect(editor.insertText).toHaveBeenCalledWith("Hello world.");
    expect(result.current.phase).toBe("idle");
  });

  it("remains available after StrictMode replays mount cleanup", async () => {
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StrictMode>{children}</StrictMode>
      ),
    });

    await act(async () => {
      await result.current.start();
    });

    expect(result.current.phase).toBe("recording");
    expect(mocks.startRecording).toHaveBeenCalledOnce();
  });

  it("cancels a recording that fails to start cleanly", async () => {
    mocks.startRecording.mockResolvedValue({
      status: "error",
      error: "microphone unavailable",
    });
    const editorRef = { current: null };
    const { result } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });

    expect(mocks.cancelRecording).toHaveBeenCalledOnce();
    expect(result.current.phase).toBe("idle");
  });

  it("cancels an active recording when the chat input unmounts", async () => {
    const editorRef = { current: null };
    const { result, unmount } = renderHook(() => useDictation({ editorRef }));

    await act(async () => {
      await result.current.start();
    });
    unmount();

    await waitFor(() => {
      expect(mocks.cancelRecording).toHaveBeenCalledOnce();
    });
  });

  it("waits for native cancellation before starting after chat reopens", async () => {
    let releaseCancellation!: () => void;
    const cancellation = new Promise<void>((resolve) => {
      releaseCancellation = resolve;
    });
    let capturing = false;
    mocks.startRecording.mockImplementation(async () => {
      if (capturing) {
        return { status: "error", error: "AlreadyRecording" };
      }
      capturing = true;
      return { status: "ok", data: null };
    });
    mocks.cancelRecording.mockImplementation(async () => {
      await cancellation;
      capturing = false;
      return { status: "ok", data: null };
    });
    const { result } = renderHook(() =>
      useDictation({ editorRef: { current: null } }),
    );
    await act(async () => {
      await result.current.start();
    });
    act(() => useTabs.setState({ chatMode: "FloatingClosed" }));
    act(() => useTabs.setState({ chatMode: "FloatingOpen" }));
    let restarted!: Promise<void>;
    await act(async () => {
      restarted = result.current.start();
    });
    expect(result.current.phase).toBe("starting");
    await act(async () => {
      releaseCancellation();
      await restarted;
    });
    expect(result.current.phase).toBe("recording");
    expect(capturing).toBe(true);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it("keeps transcription busy across close and reopen until the old batch settles", async () => {
    let finishBatch!: () => void;
    const pending = new Promise<void>((resolve) => {
      finishBatch = resolve;
    });
    mocks.runBatch.mockImplementationOnce(async (_path, options) => {
      await pending;
      options.handlePersist([
        { text: "Discarded", start_ms: 0, end_ms: 1, channel: 0 },
      ]);
    });
    const editor = {
      focus: vi.fn(),
      insertText: vi.fn(),
    } as unknown as ChatEditorHandle;
    const { result } = renderHook(() =>
      useDictation({ editorRef: { current: editor } }),
    );
    await act(async () => {
      await result.current.start();
    });
    let stopped!: Promise<void>;
    await act(async () => {
      stopped = result.current.stop();
    });
    act(() => useTabs.setState({ chatMode: "FloatingClosed" }));
    act(() => useTabs.setState({ chatMode: "FloatingOpen" }));
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.phase).toBe("transcribing");
    await act(async () => {
      finishBatch();
      await stopped;
    });
    expect(result.current.phase).toBe("idle");
    expect(editor.insertText).not.toHaveBeenCalled();
    await act(async () => {
      await result.current.start();
      await result.current.stop();
    });
    expect(editor.insertText).toHaveBeenCalledWith("Hello world.");
  });
});
