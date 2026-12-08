import { t } from "@lingui/core/macro";

// Causes d'un refus du module local, partagées par le bandeau d'écoute
// interrompue et les messages d'import (issue 896). Module sans dépendance :
// les messages d'import sont chargés par le suivi des imports d'agent, qui ne
// doit pas tirer les cartes de fournisseurs des Paramètres.

/** Cause d'un refus du module local, à insérer après deux-points. */
export function onDeviceCause(reason: string) {
  switch (reason) {
    case "disabled":
      return t`on-device transcription is disabled by your organization`;
    case "invalid":
      return t`the transcription module of this computer is missing or has been modified`;
    case "crashing":
      return t`the transcription module of this computer keeps stopping`;
    case "failed_to_start":
      return t`the transcription module of this computer did not start`;
    case "installing":
      return t`the transcription module of this computer is being installed`;
    case "measuring":
      return t`the transcription module of this computer is being measured`;
    case "not_commissioned":
      return t`this computer has not been measured, or is too slow for live transcription`;
    // Même raison que describeOnDeviceError (QA 0.8.0-3) : politique de
    // contrôle des applications ou montage noexec du dossier de données.
    case "execution_blocked":
      return t`this computer does not allow the transcription program to run from the Syntheo data folder (application control policy or noexec mount); ask your administrator`;
    default:
      return t`on-device transcription is not available`;
  }
}

/** Preuve du module local refusée, à insérer après deux-points. */
export function onDeviceAuthenticationCause() {
  return t`the transcription module of this computer could not be authenticated`;
}
