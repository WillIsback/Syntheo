import type { AITaskStore } from "~/store/zustand/ai-task";
import { listenerStore } from "~/store/zustand/listener/instance";

// Ce qui retient l'installation et la relance d'une mise à jour (issue 906) :
// une écoute ou sa finalisation, ou une synthèse en cours de rédaction. Le
// téléchargement, lui, se fait quand même.
export type UpdateBlocker = "listening" | "summary";

/** Source des tâches d'IA : celle de la fenêtre, branchée au démarrage. */
export type SummaryTaskSource = Pick<AITaskStore, "getState" | "subscribe">;

let summaryTasks: SummaryTaskSource | null = null;

export function setSummaryTaskSource(source: SummaryTaskSource | null) {
  summaryTasks = source;
}

// Même source que l'indicateur de rédaction de la note (tâches « enhance » en
// cours), synchronisée entre les fenêtres ; un titre en cours ne compte pas.
function isSummaryInProgress(): boolean {
  const tasks = summaryTasks?.getState().tasks ?? {};
  return Object.values(tasks).some(
    (task) => task.taskType === "enhance" && task.status === "generating",
  );
}

export function currentBlocker(): UpdateBlocker | null {
  const status = listenerStore.getState().live.status;
  if (status === "active" || status === "finalizing") return "listening";
  return isSummaryInProgress() ? "summary" : null;
}

/** Appelle `onChange` à chaque changement d'écoute ou de tâche d'IA. */
export function watchBlocker(
  onChange: (blocker: UpdateBlocker | null) => void,
): () => void {
  const notify = () => onChange(currentBlocker());
  const stops = [
    listenerStore.subscribe(notify),
    summaryTasks?.subscribe(notify),
  ];
  return () => {
    for (const stop of stops) stop?.();
  };
}
