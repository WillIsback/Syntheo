import { expect, it, vi } from "vitest";

import { resolveSetupReadiness } from "./setup-readiness";

import type { UsableTranscription } from "~/stt/usable-transcription";

vi.mock("@syntheo/plugin-transcription", () => ({ commands: {} }));

const t = (o: Partial<UsableTranscription>): UsableTranscription => ({
  usable: false,
  active: null,
  serverConfigured: false,
  onDeviceNotReady: false,
  onDeviceModelsUpdate: false,
  needsProvider: true,
  isLoading: false,
  ...o,
});
const missing = { status: "pending", reason: "missing_provider" } as const;

it("says ready, installing or to set up for transcription", () => {
  expect(
    resolveSetupReadiness({
      transcription: t({ isLoading: true }),
      installPhase: "idle",
      llm: missing,
      llmReady: false,
    }).transcription,
  ).toBe("loading");
  expect(
    resolveSetupReadiness({
      transcription: t({ usable: true }),
      installPhase: "idle",
      llm: missing,
      llmReady: false,
    }).transcription,
  ).toBe("ready");
  for (const installPhase of ["checking", "downloading", "tuning"] as const) {
    expect(
      resolveSetupReadiness({
        transcription: t({}),
        installPhase,
        llm: missing,
        llmReady: false,
      }).transcription,
    ).toBe("installing");
  }
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: missing,
      llmReady: false,
    }).transcription,
  ).toBe("to_set_up");
});

it("hides synthesis when the administrator turned it off", () => {
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: { status: "pending", reason: "managed_disabled" },
      llmReady: false,
    }).synthesis,
  ).toBe("hidden");
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: { status: "success", providerId: "custom", isHosted: false },
      llmReady: true,
    }).synthesis,
  ).toBe("ready");
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: { status: "pending", reason: "settings_loading" },
      llmReady: false,
    }).synthesis,
  ).toBe("loading");
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: missing,
      llmReady: false,
    }).synthesis,
  ).toBe("to_set_up");
});
