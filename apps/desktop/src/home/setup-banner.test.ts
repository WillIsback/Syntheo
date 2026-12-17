import { expect, it, vi } from "vitest";

import { homeSetupBannerOf } from "./setup-banner";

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

it("shows nothing while loading or when transcription is usable", () => {
  expect(
    homeSetupBannerOf({
      transcription: t({ isLoading: true }),
      entry: "install",
      phase: "idle",
    }),
  ).toBeNull();
  expect(
    homeSetupBannerOf({
      transcription: t({ usable: true }),
      entry: "ready",
      phase: "idle",
    }),
  ).toBeNull();
});

it("names the reason the meeting could not be recorded", () => {
  const notReady = { onDeviceNotReady: true, needsProvider: false };
  expect(
    homeSetupBannerOf({
      transcription: t({}),
      entry: "install",
      phase: "idle",
    }),
  ).toBe("no_transcription");
  expect(
    homeSetupBannerOf({
      transcription: t(notReady),
      entry: "remeasure",
      phase: "idle",
    }),
  ).toBe("remeasure");
  expect(
    homeSetupBannerOf({
      transcription: t(notReady),
      entry: "remeasure",
      phase: "tuning",
    }),
  ).toBe("tuning");
  expect(
    homeSetupBannerOf({
      transcription: t({ ...notReady, onDeviceModelsUpdate: true }),
      entry: "update",
      phase: "idle",
    }),
  ).toBe("models_update");
  expect(
    homeSetupBannerOf({
      transcription: t(notReady),
      entry: "blocked",
      phase: "idle",
    }),
  ).toBe("on_device_not_ready");
});

// Issues 943 et 949 : serveur sans clé que la sonde voit refuser. Après
// l'accueil de bienvenue, l'accueil principal rappelle que la clé manque.
it("reminds the missing transcription key, not a missing provider", () => {
  expect(
    homeSetupBannerOf({
      transcription: t({ needsProvider: false, serverKeyMissing: true }),
      entry: "install",
      phase: "idle",
    }),
  ).toBe("transcription_key_missing");
});

it("reminds the missing summary key once transcription is usable", () => {
  expect(
    homeSetupBannerOf({
      transcription: t({ usable: true, needsProvider: false }),
      entry: "ready",
      phase: "idle",
      synthesisNeedsKey: true,
    }),
  ).toBe("synthesis_key_missing");
  // La transcription d'abord : sans elle, aucune réunion à résumer.
  expect(
    homeSetupBannerOf({
      transcription: t({ needsProvider: false, serverKeyMissing: true }),
      entry: "install",
      phase: "idle",
      synthesisNeedsKey: true,
    }),
  ).toBe("transcription_key_missing");
  expect(
    homeSetupBannerOf({
      transcription: t({ isLoading: true }),
      entry: "install",
      phase: "idle",
      synthesisNeedsKey: true,
    }),
  ).toBeNull();
});
