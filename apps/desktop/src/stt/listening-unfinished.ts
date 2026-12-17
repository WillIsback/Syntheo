import { isListeningPaused } from "~/store/zustand/listener/general-shared";
import type {
  LiveState,
  SessionMode,
} from "~/store/zustand/listener/general-shared-state";
import { useListener } from "~/stt/contexts";

type ListeningState = {
  getSessionMode: (sessionId: string) => SessionMode;
  live: Pick<LiveState, "pause">;
};

/**
 * Écoute de `sessionId` pas encore terminée : en cours, en finalisation ou en
 * pause. Une pause n'ouvre aucune capture, mais « Reprendre » puis
 * « Terminer » ajoutent encore du direct et lancent la synthèse : un import
 * accepté entre-temps s'y mélangerait et donnerait deux synthèses (issue 969).
 */
export function isListeningUnfinished(
  state: ListeningState,
  sessionId: string,
): boolean {
  const mode = state.getSessionMode(sessionId);
  return (
    mode === "active" ||
    mode === "finalizing" ||
    isListeningPaused(state.live, sessionId)
  );
}

export function useListeningUnfinished(sessionId: string): boolean {
  return useListener((state) => isListeningUnfinished(state, sessionId));
}
