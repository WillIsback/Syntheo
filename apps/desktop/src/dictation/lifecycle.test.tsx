import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: null as {
    provider: string;
    model: string;
    apiKey: string;
    baseUrl: string;
  } | null,
  platform: "macos",
  settings: {
    dictation_enabled: true,
    dictation_shortcut: "Control+Alt+Space",
    dictation_hands_free: false,
    microphone_device: "",
  } as Record<string, unknown>,
  meeting: { status: "inactive", loading: false },
  configure: vi.fn(),
  setActive: vi.fn(),
  captureTarget: vi.fn(),
  startSystemRecording: vi.fn(),
  stopRecording: vi.fn(),
  cancelRecording: vi.fn(),
  insertText: vi.fn(),
  checkPermission: vi.fn(),
  getCaptureState: vi.fn(),
  runBatch: vi.fn(),
  stopTranscription: vi.fn(),
  unlisten: vi.fn(),
  listener: null as ((event: { payload: { type: string } }) => void) | null,
  toastInfo: vi.fn(),
  serverKeyMissing: false,
}));
vi.mock("./panel", () => ({ waitForDictationPanel: vi.fn(async () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {
    constructor(public onmessage: (event: unknown) => void) {}
  },
}));
vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({
    conn: mocks.connection,
    serverConn: mocks.connection,
    serverKeyMissing: mocks.serverKeyMissing,
  }),
}));
vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => mocks.platform }));
vi.mock("~/settings/queries", () => ({ useSettingsReady: () => true }));
vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) => mocks.settings[key],
}));
vi.mock("~/stt/contexts", () => ({
  useListener: (select: (state: unknown) => unknown) =>
    select({ live: mocks.meeting, stopTranscription: mocks.stopTranscription }),
}));
vi.mock("~/stt/useRunBatch", () => ({ useRunBatch: () => mocks.runBatch }));
vi.mock("@syntheo/plugin-shortcut", () => ({
  commands: { configure: mocks.configure, setActive: mocks.setActive },
  events: {
    shortcutEvent: {
      listen: vi.fn(async (listener) => {
        mocks.listener = listener;
        return mocks.unlisten;
      }),
    },
  },
}));
vi.mock("@syntheo/plugin-dictation", () => ({
  commands: {
    captureTarget: mocks.captureTarget,
    startSystemRecording: mocks.startSystemRecording,
    stopRecording: mocks.stopRecording,
    cancelRecording: mocks.cancelRecording,
    insertText: mocks.insertText,
  },
}));
vi.mock("@syntheo/plugin-permissions", () => ({
  commands: { checkPermission: mocks.checkPermission },
}));
vi.mock("@syntheo/plugin-transcription", () => ({
  commands: { getCaptureState: mocks.getCaptureState },
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { error: vi.fn(), info: mocks.toastInfo },
}));

import {
  DictationLifecycle,
  useDictationStatus,
  waitForDictationCleanup,
} from "./lifecycle";

import { resetDictationServerNoticeForTests } from "~/stt/dictation-server-notice";

describe("dictation access and lifecycle", () => {
  afterEach(async () => {
    cleanup();
    await waitForDictationCleanup();
  });
  it("retains the last transcript through reconfiguration and clears it when disabled", async () => {
    const { rerender } = render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    useDictationStatus.setState({ lastTranscript: "Recover this text" });
    mocks.settings.dictation_shortcut = "Control+Alt+D";
    rerender(<DictationLifecycle />);
    await waitFor(() =>
      expect(mocks.configure).toHaveBeenLastCalledWith("Control+Alt+D"),
    );
    expect(useDictationStatus.getState().lastTranscript).toBe(
      "Recover this text",
    );
    mocks.settings.dictation_enabled = false;
    rerender(<DictationLifecycle />);
    expect(useDictationStatus.getState().lastTranscript).toBe("");
  });

  it("unregisters dictation while capturing a shortcut and restores it afterwards", async () => {
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    act(() => useDictationStatus.setState({ capturingShortcut: true }));
    await waitFor(() => expect(mocks.configure).toHaveBeenLastCalledWith(null));
    expect(useDictationStatus.getState().ready).toBe(false);
    act(() => useDictationStatus.setState({ capturingShortcut: false }));
    await waitFor(() =>
      expect(mocks.configure).toHaveBeenLastCalledWith("Control+Alt+Space"),
    );
    expect(mocks.startSystemRecording).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    useDictationStatus.setState({ capturingShortcut: false });
    mocks.platform = "macos";
    mocks.serverKeyMissing = false;
    mocks.connection = {
      provider: "openai",
      model: "whisper-1",
      apiKey: "",
      baseUrl: "http://192.168.1.87:30010/v1",
    };
    mocks.settings.dictation_live_preview = false;
    mocks.settings.dictation_enabled = true;
    mocks.settings.dictation_shortcut = "Control+Alt+Space";
    mocks.settings.microphone_device = "";
    mocks.settings.stt_on_device = false;
    resetDictationServerNoticeForTests();
    mocks.meeting = { status: "inactive", loading: false };
    mocks.listener = null;
    for (const fn of [
      mocks.configure,
      mocks.setActive,
      mocks.startSystemRecording,
      mocks.cancelRecording,
      mocks.insertText,
    ])
      fn.mockResolvedValue({ status: "ok", data: null });
    mocks.captureTarget.mockResolvedValue({
      status: "ok",
      data: "focused-field",
    });
    mocks.checkPermission.mockResolvedValue({
      status: "ok",
      data: "authorized",
    });
    mocks.getCaptureState.mockResolvedValue({ status: "ok", data: "inactive" });
    mocks.stopRecording.mockResolvedValue({
      status: "ok",
      data: { audioBase64: "AAAA", durationMs: 1000 },
    });
    mocks.stopTranscription.mockResolvedValue(undefined);
    mocks.runBatch.mockImplementation(async (_path, options) =>
      options.handlePersist([{ text: "Hello", start_ms: 0 }]),
    );
    useDictationStatus.setState({
      ready: false,
      phase: "idle",
      lastTranscript: "",
      error: null,
      retry: 0,
      cancel: null,
    });
  });

  it.each(["disabled", "meeting"])(
    "does not register shortcuts when %s",
    async (condition) => {
      if (condition === "disabled") mocks.settings.dictation_enabled = false;
      if (condition === "meeting") mocks.meeting.status = "active";
      render(<DictationLifecycle />);
      await act(async () => {});
      expect(mocks.configure).not.toHaveBeenCalled();
      expect(mocks.startSystemRecording).not.toHaveBeenCalled();
    },
  );

  it("registers the shortcut without any account (offline, no session)", async () => {
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    expect(mocks.configure).toHaveBeenCalledWith("Control+Alt+Space");
  });

  it("registers and inserts into the captured field", async () => {
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    expect(mocks.configure).toHaveBeenCalledWith("Control+Alt+Space");
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    await act(async () => {
      mocks.listener?.({ payload: { type: "released" } });
    });
    await waitFor(() =>
      expect(mocks.insertText).toHaveBeenCalledWith("focused-field", "Hello"),
    );
    expect(mocks.startSystemRecording).toHaveBeenCalledWith(
      null,
      expect.stringMatching(/^system-dictation-/u),
      expect.objectContaining({ provider: "openai" }),
      expect.anything(),
    );
  });

  // Story 12 : la dictée système reste sur le serveur quand « Sur ce poste »
  // est allumé ; on le dit une fois par lancement.
  it("tells once that system dictation goes through the server when this computer transcribes", async () => {
    mocks.settings.stt_on_device = true;
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        mocks.listener?.({ payload: { type: "pressed" } });
      });
      await act(async () => {
        mocks.listener?.({ payload: { type: "released" } });
      });
      await waitFor(() =>
        expect(mocks.insertText).toHaveBeenCalledTimes(i + 1),
      );
      await waitFor(() =>
        expect(useDictationStatus.getState().phase).toBe("idle"),
      );
    }
    expect(mocks.startSystemRecording).toHaveBeenCalledTimes(2);
    expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo).toHaveBeenCalledWith(
      "Transcription on this computer is on, but dictation still goes through your server.",
      { id: "dictation-uses-server", duration: 8000 },
    );
  });

  it("says nothing about the server to a dictation without this computer", async () => {
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(mocks.startSystemRecording).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it("reuses the finalized live transcript even when preview display is disabled", async () => {
    mocks.settings.dictation_live_preview = false;
    mocks.connection = {
      provider: "wisprflow",
      model: "flow",
      apiKey: "test",
      baseUrl: "https://platform-api.wisprflow.ai",
    };
    mocks.stopRecording.mockResolvedValue({
      status: "ok",
      data: {
        audioBase64: "AAAA",
        durationMs: 1000,
        transcript: "Finished live.",
      },
    });
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(mocks.startSystemRecording.mock.calls[0]![2]).toEqual(
      expect.objectContaining({ provider: "wisprflow" }),
    );
    const channel = mocks.startSystemRecording.mock.calls[0]![3];
    await act(async () => {
      channel.onmessage({
        type: "transcript",
        text: "Hidden",
        partial: "words",
      });
      channel.onmessage({ type: "previewUnavailable" });
      channel.onmessage({ type: "amplitude", amplitude: 0.5 });
    });
    expect(useDictationStatus.getState()).toMatchObject({
      text: "",
      partial: "",
      previewUnavailable: false,
      amplitude: 0.5,
    });
    await act(async () => {
      mocks.listener?.({ payload: { type: "released" } });
    });
    await waitFor(() =>
      expect(mocks.insertText).toHaveBeenCalledWith(
        "focused-field",
        "Finished live.",
      ),
    );
    expect(mocks.runBatch).not.toHaveBeenCalled();
  });

  it("explains that a live-only model can't transcribe the recording afterwards", async () => {
    mocks.connection = {
      provider: "nvidia",
      model: "nemotron-3.5-asr-streaming-0.6b",
      apiKey: "",
      baseUrl: "http://192.168.1.87:9000/?provider=nvidia",
    };
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    await act(async () => {
      mocks.listener?.({ payload: { type: "released" } });
    });

    await waitFor(() =>
      expect(useDictationStatus.getState().error).toBe(
        "The live transcription of this dictation was interrupted, and this model can't transcribe the recording afterwards. Try again.",
      ),
    );
    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(mocks.insertText).not.toHaveBeenCalled();
  });

  it("reports missing microphone permission without capturing a target or audio", async () => {
    mocks.checkPermission.mockResolvedValue({ status: "ok", data: "denied" });
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(useDictationStatus.getState().owner).toBeNull();
    expect(mocks.captureTarget).not.toHaveBeenCalled();
    expect(mocks.startSystemRecording).not.toHaveBeenCalled();
    expect(useDictationStatus.getState().error).toMatch(
      /microphone permission/u,
    );
  });

  it.each(["windows", "linux"])(
    "opens the selected microphone on %s without probing a potentially missing default device",
    async (platform) => {
      mocks.platform = platform;
      mocks.settings.microphone_device = "USB microphone";
      mocks.checkPermission.mockResolvedValue({ status: "ok", data: "denied" });
      render(<DictationLifecycle />);
      await waitFor(() =>
        expect(useDictationStatus.getState().ready).toBe(true),
      );
      await act(async () => {
        mocks.listener?.({ payload: { type: "pressed" } });
      });
      expect(mocks.checkPermission).not.toHaveBeenCalled();
      expect(mocks.startSystemRecording).toHaveBeenCalledWith(
        "USB microphone",
        expect.stringMatching(/^system-dictation-/u),
        expect.objectContaining({ provider: "openai" }),
        expect.anything(),
      );
    },
  );
  it("shows live words without inserting until finish, then ignores stale preview updates", async () => {
    mocks.settings.dictation_live_preview = true;
    mocks.connection = {
      provider: "deepgram",
      model: "nova-3",
      apiKey: "test",
      baseUrl: "https://api.deepgram.com",
    };
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    const channel = mocks.startSystemRecording.mock.calls[0]![3];
    expect(mocks.startSystemRecording.mock.calls[0]![2]).toEqual(
      expect.objectContaining({ provider: "deepgram", apiKey: "test" }),
    );
    await act(async () => {
      channel.onmessage({
        type: "transcript",
        text: "Hello",
        partial: "there",
      });
    });
    expect(useDictationStatus.getState()).toMatchObject({
      text: "Hello",
      partial: "there",
      expanded: true,
    });
    expect(mocks.insertText).not.toHaveBeenCalled();
    await act(async () => {
      useDictationStatus.getState().finish?.();
    });
    await waitFor(() =>
      expect(mocks.insertText).toHaveBeenCalledWith("focused-field", "Hello"),
    );
    await act(async () => {
      channel.onmessage({ type: "transcript", text: "Stale", partial: "" });
    });
    expect(useDictationStatus.getState()).toMatchObject({
      owner: null,
      text: "",
      lastTranscript: "Hello",
    });
  });

  it("drops preview updates after cancellation and does not transcribe or insert", async () => {
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    const channel = mocks.startSystemRecording.mock.calls[0]![3];
    await act(async () => {
      useDictationStatus.getState().cancel?.();
    });
    await waitFor(() =>
      expect(useDictationStatus.getState().phase).toBe("idle"),
    );
    await act(async () => {
      channel.onmessage({
        type: "transcript",
        text: "Cancelled speech",
        partial: "",
      });
    });
    expect(useDictationStatus.getState().text).toBe("");
    expect(mocks.runBatch).not.toHaveBeenCalled();
    expect(mocks.insertText).not.toHaveBeenCalled();
  });
  it("sends the preview only to the configured on-prem endpoint", async () => {
    mocks.settings.dictation_live_preview = true;
    mocks.connection = {
      provider: "openai",
      model: "whisper-1",
      apiKey: "",
      baseUrl: "http://127.0.0.1:1234",
    };
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(mocks.startSystemRecording.mock.calls[0]![2]).toEqual(
      expect.objectContaining({ baseUrl: "http://127.0.0.1:1234", apiKey: "" }),
    );
  });

  it("dictation_without_on_prem_provider_refuses", async () => {
    mocks.settings.dictation_live_preview = true;
    mocks.connection = null;
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(mocks.captureTarget).not.toHaveBeenCalled();
    expect(mocks.startSystemRecording).not.toHaveBeenCalled();
    expect(useDictationStatus.getState().error).toMatch(
      /endpoint de transcription/u,
    );
  });

  // Issue 943 : serveur sans clé que la sonde voit refuser. Ni cible ni
  // audio ; l'erreur dit que la clé manque.
  it("refuses dictation while the server key is missing", async () => {
    mocks.connection = null;
    mocks.serverKeyMissing = true;
    render(<DictationLifecycle />);
    await waitFor(() => expect(useDictationStatus.getState().ready).toBe(true));
    await act(async () => {
      mocks.listener?.({ payload: { type: "pressed" } });
    });
    expect(mocks.captureTarget).not.toHaveBeenCalled();
    expect(mocks.startSystemRecording).not.toHaveBeenCalled();
    expect(useDictationStatus.getState().error).toBe(
      "The transcription server needs a key. Enter it to transcribe.",
    );
    mocks.serverKeyMissing = false;
  });
});
