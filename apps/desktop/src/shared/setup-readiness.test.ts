import { expect, it, vi } from "vitest";

import { resolveSetupReadiness } from "./setup-readiness";

import type { LLMConnectionStatus } from "~/ai/hooks/useLLMConnection";
import type { UsableTranscription } from "~/stt/usable-transcription";

vi.mock("@syntheo/plugin-transcription", () => ({ commands: {} }));

const t = (o: Partial<UsableTranscription>): UsableTranscription => ({
  usable: false,
  active: null,
  serverConfigured: false,
  serverKeyMissing: false,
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

// Issue 939 : serveur de synthèse sans clé que la sonde voit refuser
// (401/403). La synthèse est « à régler », avec la saisie de la clé, et non
// « prête ».
it("asks for the key of a keyless server that refuses requests", () => {
  const needsKey = resolveSetupReadiness({
    transcription: t({}),
    installPhase: "idle",
    llm: {
      status: "error",
      reason: "missing_config",
      providerId: "custom",
      missing: ["api_key"],
    },
    llmReady: false,
  });
  expect(needsKey.synthesis).toBe("to_set_up");
  expect(needsKey.synthesisNeedsKey).toBe(true);
  const others: LLMConnectionStatus[] = [
    missing,
    { status: "success", providerId: "custom", isHosted: false },
    {
      status: "error",
      reason: "missing_config",
      providerId: "custom",
      missing: ["base_url"],
    },
  ];
  for (const llm of others) {
    expect(
      resolveSetupReadiness({
        transcription: t({}),
        installPhase: "idle",
        llm,
        llmReady: llm.status === "success",
      }).synthesisNeedsKey,
    ).toBe(false);
  }
});

// Issue 943 : transcription par un serveur sans clé que la sonde voit
// refuser : « à régler », avec la saisie de la clé.
it("asks for the transcription key of a keyless server", () => {
  const needsKey = resolveSetupReadiness({
    transcription: t({ needsProvider: false, serverKeyMissing: true }),
    installPhase: "idle",
    llm: missing,
    llmReady: false,
  });
  expect(needsKey.transcription).toBe("to_set_up");
  expect(needsKey.transcriptionNeedsKey).toBe(true);
  expect(
    resolveSetupReadiness({
      transcription: t({}),
      installPhase: "idle",
      llm: missing,
      llmReady: false,
    }).transcriptionNeedsKey,
  ).toBe(false);
});
