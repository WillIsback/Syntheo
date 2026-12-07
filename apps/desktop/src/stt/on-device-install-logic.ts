import type {
  OnDeviceCommissioning,
  OnDeviceStatus,
  Probe,
  Profile,
} from "@syntheo/plugin-transcription";

import { isModelsUpdate, launchRefusal } from "./on-device";

// Règles pures du parcours « Installer sur ce poste » (0.9.0) : un seul
// bouton enchaîne vérification, téléchargement et réglage. L'étape où
// reprendre se déduit de l'état du module, jamais d'une étape enregistrée.

export type OnDeviceInstallPhase =
  | "idle"
  | "checking"
  | "downloading"
  | "tuning"
  | "ready"
  | "ineligible"
  | "failed";

export type OnDeviceInstallStep = "checking" | "downloading" | "tuning";

export const PROGRESS_WEIGHTS = {
  checking: 0.05,
  downloading: 0.7,
  tuning: 0.25,
} as const;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

/** Une seule barre pour les trois étapes, de 0 à 1. */
export function composeInstallProgress(input: {
  phase: OnDeviceInstallPhase;
  download?: { doneBytes: number; totalBytes: number } | null;
  measuring?: { current: number; total: number } | null;
}): number {
  switch (input.phase) {
    case "downloading": {
      const download = input.download;
      const ratio =
        download && download.totalBytes > 0
          ? download.doneBytes / download.totalBytes
          : 0;
      return clamp(
        PROGRESS_WEIGHTS.checking + PROGRESS_WEIGHTS.downloading * clamp(ratio),
      );
    }
    case "tuning": {
      const start = PROGRESS_WEIGHTS.checking + PROGRESS_WEIGHTS.downloading;
      const measuring = input.measuring;
      if (!measuring || measuring.total <= 0) return start;
      return clamp(
        start +
          (PROGRESS_WEIGHTS.tuning * (measuring.current - 1)) / measuring.total,
      );
    }
    case "ready":
      return 1;
    case "checking":
    case "idle":
    case "ineligible":
    case "failed":
      return 0;
  }
}

export type SwitchDecision = "turn_on" | "offer" | "keep" | "turn_off";

/**
 * Interrupteur « Sur ce poste » après l'installation ou une nouvelle mesure
 * (spec 5.1) : allumé d'office seulement sans serveur ; proposé quand un
 * serveur est configuré ; éteint si le poste ne tient plus aucun profil.
 */
export function decideSwitchAfterInstall(input: {
  profile: Profile | null;
  serverConfigured: boolean;
  alreadyOn: boolean;
}): SwitchDecision {
  if (!input.profile) return input.alreadyOn ? "turn_off" : "keep";
  if (input.alreadyOn) return "keep";
  return input.serverConfigured ? "offer" : "turn_on";
}

export type InstallEntry =
  | "unavailable"
  | "install"
  | "resume"
  | "update"
  | "remeasure"
  | "too_slow"
  | "blocked"
  | "ready";

/** Où en est le module, d'après son état. */
export function installEntryOf(input: {
  status: OnDeviceStatus | null | undefined;
  commissioning: OnDeviceCommissioning | null | undefined;
  onDeviceChosen: boolean;
}): InstallEntry {
  const { status, commissioning } = input;
  if (!status?.allowed || !status.companion) return "unavailable";
  const models = status.models;
  if (models.kind === "missing") return "install";
  if (isModelsUpdate(models)) return "update";
  if (models.kind === "partial") return "resume";
  if (!commissioning) return input.onDeviceChosen ? "remeasure" : "resume";
  if (launchRefusal(commissioning)) return "blocked";
  if (!commissioning.profile) return "too_slow";
  return "ready";
}

export type IneligibleReason = "not_powerful" | "disk" | "power";

const DISK_REFUSALS = new Set(["not_enough_disk", "disk_unknown"]);

/** Pourquoi le poste ne peut pas transcrire seul, quand il ne le peut pas. */
export function ineligibleReasonOf(input: {
  probe: Probe | null;
  commissioning: OnDeviceCommissioning | null | undefined;
}): IneligibleReason | null {
  const verdict = input.probe?.verdict;
  if (verdict?.kind === "refuse") {
    if (
      verdict.reasons.length > 0 &&
      verdict.reasons.every((reason) => DISK_REFUSALS.has(reason))
    ) {
      return "disk";
    }
    if (input.probe?.powerAdvice) return "power";
    return "not_powerful";
  }
  if (input.commissioning && !input.commissioning.profile) {
    return "not_powerful";
  }
  return null;
}

/**
 * Nouvelle mesure d'office (spec 5.7) : seulement quand elle manque, hors
 * parcours en cours, hors écoute, sur secteur ou sur un poste fixe, et une
 * seule fois.
 */
export function shouldAutoRemeasure(input: {
  entry: InstallEntry;
  phase: OnDeviceInstallPhase;
  capturing: boolean;
  onBattery: boolean | null;
  alreadyTried: boolean;
}): boolean {
  return (
    input.entry === "remeasure" &&
    input.phase === "idle" &&
    !input.capturing &&
    input.onBattery !== true &&
    !input.alreadyTried
  );
}
