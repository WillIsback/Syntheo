import { t } from "@lingui/core/macro";

import type { ToastType } from "./types";

import type { UpdateBlocker } from "~/services/updater/activity";
import {
  downloadPercent,
  formatMegabytes,
  updateErrorMessage,
} from "~/services/updater/messages";
import type { UpdaterErrorCode } from "~/services/updater/store";

// Toast de mise à jour de la barre latérale (issue 906) : le bouton
// « Mettre à jour » télécharge, installe et relance sans passer par les
// Paramètres ; la progression s'affiche dans le toast. Après une écoute ou
// une synthèse, un seul bouton « Redémarrer pour terminer », jamais de
// relance automatique.

export type UpdateToastState = {
  phase: string;
  version: string | null;
  installable: boolean;
  progress: { downloaded: number; total: number | null } | null;
  blocker: UpdateBlocker | null;
  error: UpdaterErrorCode | null;
  failedStep: "check" | "download" | "install" | null;
};

export type UpdateToastActions = {
  onUpdate: () => void | Promise<void>;
  onRestart: () => void | Promise<void>;
  /** .deb et MSI : la section des Paramètres et son lien. */
  onOpenUpdate: () => void;
  onRetry: () => void | Promise<void>;
};

// Fermé pour cette session, par version et par étape : fermer l'annonce ne
// cache pas « Redémarrer pour terminer ».
function closable(step: string, version: string): ToastType["lifecycle"] {
  return {
    type: "persistent",
    dismissal: "session",
    dismissalId: `update-${step}-${version}`,
  };
}

export function createUpdateToast(
  state: UpdateToastState,
  actions: UpdateToastActions,
  locale: string,
): ToastType | null {
  const { phase, version } = state;
  if (!version) return null;

  switch (phase) {
    case "available":
      return state.installable
        ? {
            id: "update-available",
            description: t`Version ${version} is available`,
            detail: t`Syntheo downloads it, installs it and restarts.`,
            primaryAction: { label: t`Update`, onClick: actions.onUpdate },
            lifecycle: closable("available", version),
          }
        : {
            id: "update-available",
            description: t`Version ${version} is available`,
            detail: t`See what's new and update from Settings.`,
            primaryAction: {
              label: t`See the update`,
              onClick: actions.onOpenUpdate,
            },
            lifecycle: closable("available", version),
          };
    case "downloading": {
      const percent = downloadPercent(state.progress);
      const amount =
        percent !== null
          ? `${percent}%`
          : formatMegabytes(state.progress?.downloaded ?? 0, locale);
      return {
        id: "update-downloading",
        description: t`Downloading version ${version}… ${amount}`,
        loading: true,
        lifecycle: closable("downloading", version),
      };
    }
    case "ready":
      if (state.blocker) {
        return {
          id: "update-waiting",
          description: t`Version ${version} is downloaded`,
          detail:
            state.blocker === "listening"
              ? t`Restart once the recording has ended.`
              : t`Restart once the summary is written.`,
          lifecycle: closable("waiting", version),
        };
      }
      return {
        id: "update-ready",
        description: t`Version ${version} is ready`,
        detail: t`Your notes are saved before Syntheo restarts.`,
        primaryAction: {
          label: t`Restart to finish`,
          onClick: actions.onRestart,
        },
        lifecycle: closable("ready", version),
      };
    case "installing":
      return {
        id: "update-installing",
        description: t`Installing… Syntheo will restart.`,
        loading: true,
        lifecycle: closable("installing", version),
      };
    case "error":
      // L'échec d'une vérification demandée s'affiche dans les Paramètres.
      if (state.failedStep === "check" || state.failedStep === null) {
        return null;
      }
      return {
        id: "update-error",
        description: updateErrorMessage(state.error),
        variant: "error",
        primaryAction:
          state.error === "signature"
            ? undefined
            : { label: t`Try again`, onClick: actions.onRetry },
        lifecycle: closable("error", version),
      };
    default:
      return null;
  }
}
