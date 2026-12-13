import { describe, expect, it, vi } from "vitest";

import {
  AUDIO_IMPORT_FAILED_TOAST_DURATION_MS,
  describeAudioImportError,
  describeAudioImportUnavailable,
  ensureAudioImportAvailable,
  getAudioImportAvailability,
  getBatchAvailability,
  notifyAudioImportFailed,
} from "./audio-import-feedback";
import { AudioUploadTooLargeError } from "./audio-upload-stream";
import { TranscriptionKeyMissingError } from "./transcription-key";

import { useServerWizard } from "~/settings/ai/wizard/open";

const { toastErrorMock, toastWarningMock } = vi.hoisted(() => ({
  toastErrorMock: vi.fn(),
  toastWarningMock: vi.fn(),
}));

vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { error: toastErrorMock, warning: toastWarningMock },
}));

vi.mock("./useSTTConnection", () => ({
  useSTTConnection: () => ({ conn: null, serverConn: null }),
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: { getState: () => ({ openNew: vi.fn() }) },
}));

describe("getAudioImportAvailability", () => {
  it("imports by batch with a batch-capable OpenAI-protocol model", () => {
    expect(
      getAudioImportAvailability(
        { provider: "openai", model: "whisper-1" },
        { active: false, usable: false },
      ),
    ).toEqual({ status: "ready", route: "batch", target: "server" });
  });

  it("imports through the real-time stream with a live-only NVIDIA model", () => {
    const availability = getAudioImportAvailability(
      {
        provider: "nvidia",
        model: "nemotron-3.5-asr-streaming-0.6b",
      },
      { active: false, usable: false },
    );

    expect(availability).toEqual({
      status: "ready",
      route: "realtime",
      target: "server",
    });
    expect(describeAudioImportUnavailable(availability)).toBeNull();
  });

  it("refuses a model with neither batch nor real-time transcription", () => {
    const availability = getAudioImportAvailability(
      {
        provider: "unknown",
        model: "unknown-model",
      },
      { active: false, usable: false },
    );

    expect(availability).toEqual({ status: "unsupported" });
    expect(describeAudioImportUnavailable(availability)).toBe(
      "This model can't transcribe a file. Choose another transcription model.",
    );
  });

  it("refuses when no transcription service is set up", () => {
    expect(
      getAudioImportAvailability(null, { active: false, usable: false }),
    ).toEqual({
      status: "no_provider",
    });
  });

  // Issue 943 : serveur sans clé que la sonde voit refuser. Rien ne part ;
  // le toast dit que la clé manque et mène à sa saisie.
  it("refuses an import while the server key is missing", () => {
    const availability = getAudioImportAvailability(null, {
      active: false,
      usable: false,
      serverKeyMissing: true,
    });
    expect(availability).toEqual({ status: "key_missing" });
    expect(ensureAudioImportAvailable(availability)).toBe(false);
    const [, options] = toastWarningMock.mock.lastCall ?? [];
    expect(options.description).toBe(
      "The transcription server needs a key. Enter it to transcribe.",
    );
    expect(options.action.label).toBe("Enter the key");
    options.action.onClick();
    expect(useServerWizard.getState()).toMatchObject({
      kind: "stt",
      start: "key",
    });
    useServerWizard.getState().close();
  });
});

// Story 13 (issue 824) : « Sur ce poste » transcrit aussi un fichier importé.
describe("import par « Sur ce poste »", () => {
  const localConn = {
    provider: "nvidia",
    model: "nemotron-3.5-asr-streaming-0.6b",
  };
  const nvidiaConn = { provider: "openai", model: "whisper-1" };

  it("imports through this computer even when a server is configured", () => {
    expect(
      getAudioImportAvailability(localConn, { active: true, usable: true }),
    ).toEqual({ status: "ready", route: "realtime", target: "on_device" });
  });

  it("says the computer is not ready instead of asking for a server", () => {
    const availability = getAudioImportAvailability(null, {
      active: true,
      usable: false,
    });
    expect(availability).toEqual({ status: "on_device_not_ready" });
    expect(describeAudioImportUnavailable(availability)).not.toMatch(/server/i);
  });

  it("names missing models when that is the reason", () => {
    expect(
      describeAudioImportUnavailable({
        status: "on_device_not_ready",
        reason: "models_missing",
      }),
    ).toMatch(/models of this computer are not installed/);
  });

  it("keeps the server route when this computer is off", () => {
    expect(
      getAudioImportAvailability(nvidiaConn, { active: false, usable: false }),
    ).toEqual({ status: "ready", route: "batch", target: "server" });
  });
});

describe("getBatchAvailability", () => {
  it("keeps batch-only features off with a live-only model", () => {
    expect(
      getBatchAvailability({
        provider: "nvidia",
        model: "nemotron-3.5-asr-streaming-0.6b",
      }),
    ).toEqual({ status: "live_only" });
    expect(
      getBatchAvailability({ provider: "openai", model: "whisper-1" }),
    ).toEqual({ status: "ready" });
    expect(getBatchAvailability(null)).toEqual({ status: "no_provider" });
  });
});

describe("describeAudioImportError", () => {
  // Issue 956 : refus d'un import faute de clé, dit tel quel.
  it("asks for the transcription key", () => {
    expect(describeAudioImportError(new TranscriptionKeyMissingError())).toBe(
      "The transcription server needs a key. Enter it to transcribe.",
    );
  });

  it("explains a file over the in-memory limit", () => {
    expect(describeAudioImportError(new AudioUploadTooLargeError())).toBe(
      "This file is too large to import (2 GB maximum).",
    );
  });

  it("hides internal upload codes", () => {
    expect(
      describeAudioImportError(new Error("audio_upload_size_mismatch")),
    ).toBe("Syntheo couldn't read this file.");
  });

  // Issue 714 : refus clair d'un fichier Opus, sur les deux protocoles.
  it("explains that Opus files are not supported yet", () => {
    for (const raw of [
      "unsupported audio codec: opus",
      "Syntheo couldn't read this file: unsupported audio codec: opus",
    ]) {
      expect(describeAudioImportError(new Error(raw))).toMatch(
        /Opus files .* are not supported yet/,
      );
    }
  });

  // Issue 654 : plafond de durée, sur les deux protocoles.
  it("explains a recording longer than the import cap", () => {
    for (const raw of [
      "recording_too_long",
      "Syntheo couldn't read this file: recording_too_long",
    ]) {
      expect(describeAudioImportError(new Error(raw))).toMatch(
        /longer than 6 hours/,
      );
    }
  });

  // QA 0.9.0-1 (issue 896) : un échec du module local ne s'affiche jamais
  // en anglais brut.
  it("explains an on-device import failure without the raw text", () => {
    const crashing = describeAudioImportError(
      new Error("on-device transcription unavailable (crashing)"),
    );
    expect(crashing).toBe(
      "Transcription on this computer could not process the file: the transcription module of this computer keeps stopping.",
    );
    expect(
      describeAudioImportError(
        new Error("on-device transcription unavailable (something_new)"),
      ),
    ).toBe(
      "Transcription on this computer could not process the file: on-device transcription is not available.",
    );
    expect(
      describeAudioImportError(
        new Error("on-device transcription module could not be authenticated"),
      ),
    ).toBe(
      "Transcription on this computer could not process the file: the transcription module of this computer could not be authenticated.",
    );
  });

  // Issue 713 : un message brut du serveur reste traduit, après la règle
  // Opus.
  it("still translates a raw server error", () => {
    expect(
      describeAudioImportError(
        new Error('UnexpectedStatus { status: 500, body: "x" }'),
      ),
    ).toMatch(/returned an error \(500\)/);
  });
});

describe("notifyAudioImportFailed", () => {
  it("closes on its own after about 12 seconds and keeps its actions", () => {
    toastErrorMock.mockClear();

    notifyAudioImportFailed(new Error("disk full"));

    expect(AUDIO_IMPORT_FAILED_TOAST_DURATION_MS).toBe(12_000);
    expect(toastErrorMock).toHaveBeenCalledWith(
      "Audio import failed",
      expect.objectContaining({
        id: "audio-import-failed",
        description: "disk full",
        duration: 12_000,
        keepDuration: true,
        action: expect.objectContaining({ label: "Transcription settings" }),
      }),
    );
    const options = toastErrorMock.mock.calls[0][1];
    expect(options.closeButton).not.toBe(false);
    expect(options.dismissible).not.toBe(false);
  });
});
