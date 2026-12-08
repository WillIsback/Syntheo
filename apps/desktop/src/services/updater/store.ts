import { Channel } from "@tauri-apps/api/core";
import { create } from "zustand";

import {
  currentBlocker,
  setSummaryTaskSource,
  type SummaryTaskSource,
  type UpdateBlocker,
  watchBlocker,
} from "./activity";

import { installUpdateAndRelaunch } from "~/shared/relaunch";
import {
  commands,
  type DownloadEvent,
  type UpdaterError,
} from "~/types/tauri.gen";

// Mise à jour intégrée (issue 593) : état de la vérification, du
// téléchargement et de l'installation, au-dessus des commandes Rust
// updater_check / updater_download / updater_install. Le téléchargement et
// l'installation sont séparés : on peut télécharger pendant une réunion et
// n'installer qu'ensuite. Un seul bouton les enchaîne (issue 906) : `updateNow()`.

type AvailableUpdate = {
  version: string;
  notes: string | null;
  date: string | null;
  // `false` : .deb, MSI ou type inconnu, annonce avec lien seulement.
  installable: boolean;
  releaseUrl: string;
};

type UpdaterPhase =
  | "idle"
  | "unavailable"
  | "checking"
  | "up_to_date"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "error";

/** Code d'erreur stable (Rust) ; « other » pour une erreur côté interface. */
export type UpdaterErrorCode = UpdaterError;

type UpdaterState = {
  phase: UpdaterPhase;
  update: AvailableUpdate | null;
  progress: { downloaded: number; total: number | null } | null;
  error: UpdaterErrorCode | null;
  // Étape en échec : le toast ne reprend pas l'échec d'une vérification
  // demandée depuis les Paramètres.
  failedStep: "check" | "download" | "install" | null;
  // Écoute ou synthèse en cours : l'installation attend (issue 906).
  blocker: UpdateBlocker | null;
  // `false` : build `devtools` (alpha), sans mise à jour intégrée. `null` tant
  // que la commande n'a pas répondu.
  supported: boolean | null;
  loadSupport: () => Promise<void>;
  check: (options: { manual: boolean }) => Promise<void>;
  download: () => Promise<void>;
  install: () => Promise<void>;
  /** Le bouton « Mettre à jour » : télécharge, installe et relance. */
  updateNow: () => Promise<void>;
  /** Après un échec : nouvelle vérification, puis reprise. */
  retry: () => Promise<void>;
  /** Branche les tâches d'IA de la fenêtre ; renvoie l'arrêt du suivi. */
  connectActivity: (source: SummaryTaskSource | null) => () => void;
};

// Erreur d'une commande Rust, avec son code (issue 601).
class UpdaterCommandError extends Error {
  constructor(readonly code: UpdaterErrorCode) {
    super(`updater: ${code}`);
  }
}

function errorCode(error: unknown): UpdaterErrorCode {
  return error instanceof UpdaterCommandError ? error.code : "other";
}

export const useUpdater = create<UpdaterState>((set, get) => ({
  phase: "idle",
  update: null,
  progress: null,
  error: null,
  failedStep: null,
  blocker: null,
  supported: null,

  loadSupport: async () => {
    if (get().supported !== null) return;
    let supported = true;
    try {
      supported = await commands.updaterSupported();
    } catch (error) {
      console.warn("[updater] failed to read support", error);
    }
    set((state) => ({
      supported,
      // Alpha `devtools` : indisponible dès l'ouverture, sans attendre la
      // vérification différée (issue 601).
      phase: !supported && state.phase === "idle" ? "unavailable" : state.phase,
    }));
  },

  check: async ({ manual }) => {
    const { phase } = get();
    if (
      phase === "checking" ||
      phase === "downloading" ||
      phase === "installing"
    ) {
      return;
    }
    set({ phase: "checking", error: null, failedStep: null });
    try {
      const result = await commands.updaterCheck();
      if (result.status === "error") {
        throw new UpdaterCommandError(result.error);
      }
      const check = result.data;
      if (check.status === "unavailable") {
        set({ phase: "unavailable", update: null });
      } else if (check.status === "up_to_date") {
        set({ phase: "up_to_date", update: null });
      } else {
        set({
          // La version trouvée est déjà téléchargée : elle reste prête à être
          // installée (issue 601).
          phase: check.downloaded ? "ready" : "available",
          progress: null,
          update: {
            version: check.version,
            notes: check.notes,
            date: check.date,
            installable: check.installable,
            releaseUrl: check.release_url,
          },
        });
      }
    } catch (error) {
      // Hors ligne, proxy, pare-feu : la vérification au démarrage échoue en
      // silence ; la vérification demandée affiche l'erreur.
      const code = errorCode(error);
      if (code === "unavailable") {
        set({ phase: "unavailable", update: null });
      } else if (manual) {
        console.warn("[updater] check failed", error);
        set({ phase: "error", error: code, failedStep: "check" });
      } else {
        console.warn("[updater] automatic check failed", error);
        set({ phase: "idle" });
      }
    }
  },

  download: async () => {
    const { phase, update } = get();
    if (phase !== "available" || !update?.installable) return;
    set({
      phase: "downloading",
      progress: { downloaded: 0, total: null },
      error: null,
      failedStep: null,
    });
    const channel = new Channel<DownloadEvent>();
    channel.onmessage = (event) => {
      if (event.event === "progress") {
        set({
          progress: { downloaded: event.downloaded, total: event.total },
        });
      }
    };
    try {
      const result = await commands.updaterDownload(channel);
      if (result.status === "error") {
        throw new UpdaterCommandError(result.error);
      }
      set({ phase: "ready" });
    } catch (error) {
      console.warn("[updater] download failed", error);
      set({ phase: "error", error: errorCode(error), failedStep: "download" });
    }
  },

  install: async () => {
    if (get().phase !== "ready") return;
    if (currentBlocker()) {
      // Jamais pendant une écoute, une finalisation ou la rédaction d'une
      // synthèse : l'interface désactive déjà le bouton, ce garde couvre les
      // autres appels.
      return;
    }
    set({ phase: "installing", error: null, failedStep: null });
    try {
      await installUpdateAndRelaunch(async () => {
        const result = await commands.updaterInstall();
        if (result.status === "error") {
          throw new UpdaterCommandError(result.error);
        }
      });
    } catch (error) {
      console.warn("[updater] install failed", error);
      set({ phase: "error", error: errorCode(error), failedStep: "install" });
    }
  },

  updateNow: async () => {
    const { phase, update } = get();
    if (phase === "ready") {
      await get().install();
      return;
    }
    if (phase !== "available" || !update?.installable) return;
    // Une écoute ou une synthèse vue pendant le téléchargement, même finie
    // depuis : pas de relance automatique juste après une réunion, la
    // personne relit peut-être ses notes. « Redémarrer pour terminer » attend
    // son clic.
    let interrupted = currentBlocker() !== null;
    const stop = watchBlocker((blocker) => {
      if (blocker) interrupted = true;
    });
    try {
      await get().download();
    } finally {
      stop();
    }
    if (get().phase !== "ready" || interrupted) return;
    await get().install();
  },

  retry: async () => {
    await get().check({ manual: true });
    await get().updateNow();
  },

  connectActivity: (source) => {
    setSummaryTaskSource(source);
    const refresh = (blocker: UpdateBlocker | null) => {
      if (get().blocker !== blocker) set({ blocker });
    };
    refresh(currentBlocker());
    return watchBlocker(refresh);
  },
}));
