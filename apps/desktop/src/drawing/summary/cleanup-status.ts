// État de la mise au propre de chaque croquis de la synthèse (spec § 2.3) :
// « en cours » pendant la passe, « échec » si elle n'a rien donné. Tenu en
// mémoire seulement : un échec se signale discrètement dans le pied de la
// figure, jusqu'au prochain essai ou au redémarrage.
import { create } from "zustand";

/** `incomplete` : le modèle n'a rien rendu, le schéma provisoire reste. */
export type CleanupState = "pending" | "failed" | "incomplete";

type CleanupStatusStore = {
  states: Record<string, CleanupState>;
  set: (key: string, state: CleanupState | null) => void;
};

export const useCleanupStatusStore = create<CleanupStatusStore>((set) => ({
  states: {},
  set: (key, state) =>
    set((store) => {
      const states = { ...store.states };
      if (state) states[key] = state;
      else delete states[key];
      return { states };
    }),
}));

export function cleanupKey(sessionId: string, sketchAttachmentId: string) {
  return `${sessionId}:${sketchAttachmentId}`;
}

export function setCleanupState(
  sessionId: string,
  sketchAttachmentId: string,
  state: CleanupState | null,
) {
  useCleanupStatusStore
    .getState()
    .set(cleanupKey(sessionId, sketchAttachmentId), state);
}

export function useCleanupState(
  sessionId: string,
  sketchAttachmentId: string | null,
): CleanupState | null {
  return useCleanupStatusStore((store) =>
    sketchAttachmentId
      ? (store.states[cleanupKey(sessionId, sketchAttachmentId)] ?? null)
      : null,
  );
}
