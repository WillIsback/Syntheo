import { t } from "@lingui/core/macro";
import { create } from "zustand";

import { toast } from "@syntheo/ui/components/ui/toast";

import { listenerStore } from "~/store/zustand/listener/instance";

// L'écoute passe avant l'import d'un fichier par « Sur ce poste » (0.9.0,
// spec 5.8) : le module local ne mène pas les deux de front. Un import
// demandé pendant une écoute attend sa fin ; une écoute qui démarre met
// l'import en cours en pause, et il repart tout seul à la fin de l'écoute.
// Un import vers un serveur n'est pas concerné.

type LocalImportPhase =
  | "running"
  | "waiting_for_listening"
  | "paused_for_listening";

export const useLocalImportPhase = create<{ phase: LocalImportPhase | null }>(
  () => ({ phase: null }),
);

const setPhase = (phase: LocalImportPhase | null) =>
  useLocalImportPhase.setState({ phase });

const TOAST_ID = "local-import-priority";

/** Pause demandée par une écoute : un rejet de l'envoi n'est pas une erreur. */
class PausedForListening extends Error {}

/**
 * La note n'existe plus à la fin de l'attente (supprimée pendant l'écoute,
 * issue 902) : l'import s'arrête avant de transcrire. Pas une erreur à
 * afficher.
 */
export class LocalImportCancelled extends Error {
  constructor() {
    super("Local import cancelled: the note no longer exists.");
  }
}

// Imports locaux en cours (plusieurs notes peuvent importer à la fois).
const running = new Set<AbortController>();
let pending = 0;

function listening(): boolean {
  const { live } = listenerStore.getState();
  return live.status !== "inactive" || live.loading;
}

/** Résout quand aucune écoute n'est active ; rejette sur `signal` annulé. */
export function waitForListeningToEnd(signal?: AbortSignal): Promise<void> {
  if (!listening()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = () => {
      unsubscribe();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal?.reason ?? new DOMException("aborted", "AbortError"));
    };
    const unsubscribe = listenerStore.subscribe(() => {
      if (!listening()) {
        finish();
        resolve();
      }
    });
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/** Appelée au démarrage d'une écoute : met en pause l'import local en cours et le fait reprendre à la fin de l'écoute. */
export function pauseLocalImportForListening(): void {
  for (const controller of running) controller.abort(new PausedForListening());
}

/**
 * Lance un import vers le module local en respectant la priorité de
 * l'écoute. `run` reçoit un signal qui s'annule à la pause ; après une
 * pause, l'import repart au début du fichier, une seule transcription est
 * enregistrée (un envoi annulé n'écrit rien).
 */
export async function runLocalImport<T>(
  run: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  { isGone }: { isGone?: () => Promise<boolean> } = {},
): Promise<T> {
  let paused = false;
  pending += 1;
  try {
    for (;;) {
      signal?.throwIfAborted();
      if (listening()) {
        setPhase(paused ? "paused_for_listening" : "waiting_for_listening");
        if (!paused) {
          toast.info(t`The import will resume when listening ends.`, {
            id: TOAST_ID,
          });
        }
        await waitForListeningToEnd(signal);
        signal?.throwIfAborted();
        if (await isGone?.()) {
          toast.dismiss(TOAST_ID);
          throw new LocalImportCancelled();
        }
      }
      const controller = new AbortController();
      const forward = () => controller.abort(signal?.reason);
      signal?.addEventListener("abort", forward, { once: true });
      running.add(controller);
      setPhase("running");
      try {
        return await run(controller.signal);
      } catch (error) {
        const pausedNow =
          controller.signal.reason instanceof PausedForListening &&
          !signal?.aborted;
        if (!pausedNow) throw error;
        paused = true;
        setPhase("paused_for_listening");
        toast.info(
          t`Import paused during listening. It will resume on its own.`,
          { id: TOAST_ID },
        );
      } finally {
        signal?.removeEventListener("abort", forward);
        running.delete(controller);
      }
    }
  } finally {
    pending -= 1;
    // La phase ne s'efface qu'une fois le dernier import local terminé.
    if (pending === 0) setPhase(null);
  }
}
