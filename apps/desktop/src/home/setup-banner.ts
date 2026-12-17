import type {
  InstallEntry,
  OnDeviceInstallPhase,
} from "~/stt/on-device-install-logic";
import type { UsableTranscription } from "~/stt/usable-transcription";

// Bandeau de l'accueil principal (0.9.0, story 7) : tant que la
// transcription n'est pas prête, il dit pourquoi une réunion ne pourrait pas
// être enregistrée (spec 5.6 : pas de notion de « première réunion »).
// Ensuite, il rappelle la clé qui manque au serveur de synthèse (issue 949).

export type HomeSetupBannerReason =
  | "no_transcription"
  | "remeasure"
  | "tuning"
  | "models_update"
  | "on_device_not_ready"
  // Serveur sans clé que la sonde voit refuser (issues 943 et 949).
  | "transcription_key_missing"
  | "synthesis_key_missing";

export type HomeSetupBanner = {
  reason: HomeSetupBannerReason;
  onAction?: () => void;
};

export function homeSetupBannerOf(input: {
  transcription: UsableTranscription;
  entry: InstallEntry;
  phase: OnDeviceInstallPhase;
  synthesisNeedsKey?: boolean;
}): HomeSetupBannerReason | null {
  const { transcription, entry, phase, synthesisNeedsKey = false } = input;
  if (transcription.isLoading) return null;
  // La transcription d'abord : sans elle, aucune réunion à résumer.
  if (transcription.usable) {
    return synthesisNeedsKey ? "synthesis_key_missing" : null;
  }
  if (phase === "tuning") return "tuning";
  if (entry === "remeasure") return "remeasure";
  if (transcription.onDeviceModelsUpdate) return "models_update";
  if (transcription.onDeviceNotReady) return "on_device_not_ready";
  if (transcription.serverKeyMissing) return "transcription_key_missing";
  return "no_transcription";
}
