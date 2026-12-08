import type {
  InstallEntry,
  OnDeviceInstallPhase,
} from "~/stt/on-device-install-logic";
import type { UsableTranscription } from "~/stt/usable-transcription";

// Bandeau de l'accueil principal (0.9.0, story 7) : tant que la
// transcription n'est pas prête, il dit pourquoi une réunion ne pourrait pas
// être enregistrée (spec 5.6 : pas de notion de « première réunion »).

export type HomeSetupBannerReason =
  | "no_transcription"
  | "remeasure"
  | "tuning"
  | "models_update"
  | "on_device_not_ready";

export type HomeSetupBanner = {
  reason: HomeSetupBannerReason;
  onAction?: () => void;
};

export function homeSetupBannerOf(input: {
  transcription: UsableTranscription;
  entry: InstallEntry;
  phase: OnDeviceInstallPhase;
}): HomeSetupBannerReason | null {
  const { transcription, entry, phase } = input;
  if (transcription.isLoading || transcription.usable) return null;
  if (phase === "tuning") return "tuning";
  if (entry === "remeasure") return "remeasure";
  if (transcription.onDeviceModelsUpdate) return "models_update";
  if (transcription.onDeviceNotReady) return "on_device_not_ready";
  return "no_transcription";
}
