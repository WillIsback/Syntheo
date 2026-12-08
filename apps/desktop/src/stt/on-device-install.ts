import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { create } from "zustand";

import {
  commands as transcriptionCommands,
  type OnDeviceModels,
  type Probe,
  type Profile,
} from "@syntheo/plugin-transcription";

import {
  cancelOnDeviceCommissioning,
  type DownloadLeftover,
  downloadLeftover,
  downloadOnDeviceModels,
  installOnDeviceModelsFromFolder,
  launchRefusal,
  loadOnDeviceStatus,
  ON_DEVICE_COMMISSIONING_QUERY_KEY,
  ON_DEVICE_STATUS_QUERY_KEY,
  runOnDeviceCommissioning,
  runOnDeviceProbe,
} from "./on-device";
import {
  composeInstallProgress,
  decideSwitchAfterInstall,
  type OnDeviceInstallPhase,
  type OnDeviceInstallStep,
  type SwitchDecision,
} from "./on-device-install-logic";

import { getStoredSettingValues, setSettingValues } from "~/settings/queries";
import { useUsableTranscription } from "~/stt/usable-transcription";

// Installation de « Sur ce poste » en un bouton (0.9.0) : vérification,
// téléchargement, réglage. L'orchestrateur vit au niveau du module, hors de
// la carte : la mesure se termine et l'interrupteur s'allume même si la carte
// est démontée (spec 5.1). Rien n'est enregistré : après un redémarrage,
// la reprise se déduit de l'état du module (installEntryOf).

export type OnDeviceInstallError = {
  step: OnDeviceInstallStep;
  code: string;
  leftover?: DownloadLeftover;
};

export type OnDeviceInstallOutcome = {
  probe: Probe | null;
  profile: Profile | null;
  switchDecision: SwitchDecision | null;
};

type Progress = { doneBytes: number; totalBytes: number };
type Measuring = { current: number; total: number };

type InstallState = {
  phase: OnDeviceInstallPhase;
  error: OnDeviceInstallError | null;
  download: Progress | null;
  measuring: Measuring | null;
  outcome: OnDeviceInstallOutcome;
};

const EMPTY_OUTCOME: OnDeviceInstallOutcome = {
  probe: null,
  profile: null,
  switchDecision: null,
};

const initialState = (): InstallState => ({
  phase: "idle",
  error: null,
  download: null,
  measuring: null,
  outcome: EMPTY_OUTCOME,
});

const useInstallStore = create<InstallState>(initialState);

const RUNNING: readonly OnDeviceInstallPhase[] = [
  "checking",
  "downloading",
  "tuning",
];

let bound: { queryClient: QueryClient | null; serverConfigured: boolean } = {
  queryClient: null,
  serverConfigured: false,
};
let cancelRequested = false;

/** Lie l'orchestrateur au client de requêtes et à l'état du serveur. */
export function bindOnDeviceInstall(input: {
  queryClient: QueryClient;
  serverConfigured: boolean;
}): void {
  bound = input;
}

export function resetOnDeviceInstallForTests(): void {
  useInstallStore.setState(initialState(), true);
  bound = { queryClient: null, serverConfigured: false };
  cancelRequested = false;
}

const set = (patch: Partial<InstallState>) => useInstallStore.setState(patch);
const setOutcome = (patch: Partial<OnDeviceInstallOutcome>) =>
  set({ outcome: { ...useInstallStore.getState().outcome, ...patch } });

function refresh() {
  const client = bound.queryClient;
  if (!client) return;
  void client.invalidateQueries({ queryKey: ON_DEVICE_STATUS_QUERY_KEY });
  void client.invalidateQueries({
    queryKey: ON_DEVICE_COMMISSIONING_QUERY_KEY,
  });
}

function fail(
  step: OnDeviceInstallStep,
  code: string,
  leftover?: DownloadLeftover,
) {
  set({
    phase: "failed",
    download: null,
    measuring: null,
    error: leftover ? { step, code, leftover } : { step, code },
  });
}

const backToIdle = () =>
  set({ phase: "idle", download: null, measuring: null, error: null });

/** Interroge `read` à intervalle régulier ; rend la fonction d'arrêt. */
function poll(read: () => Promise<void>, intervalMs: number): () => void {
  const timer = setInterval(
    () => void read().catch(() => undefined),
    intervalMs,
  );
  return () => clearInterval(timer);
}

const codeOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function check(): Promise<boolean> {
  set({ phase: "checking" });
  let probe: Probe;
  try {
    probe = await runOnDeviceProbe();
  } catch {
    if (cancelRequested) return (backToIdle(), false);
    return (fail("checking", "probe_failed"), false);
  }
  if (cancelRequested) return (backToIdle(), false);
  setOutcome({ probe });
  refresh();
  const kind = probe.verdict.kind;
  if (kind === "propose" || kind === "propose_degraded") return true;
  if (kind === "refuse") set({ phase: "ineligible" });
  else fail("checking", "interrupted");
  return false;
}

async function download(source?: "download" | "folder"): Promise<boolean> {
  const status = await loadOnDeviceStatus();
  // « Annuler » pendant cette lecture : la phase était encore « checking ».
  if (cancelRequested) return (backToIdle(), false);
  if (status.models.kind === "installed") return true;
  const before: OnDeviceModels = status.models;
  set({ phase: "downloading", download: null });
  const stop = poll(async () => {
    const result = await transcriptionCommands.onDeviceInstallProgress();
    if (result.status === "ok") set({ download: result.data });
  }, 500);
  let models: OnDeviceModels | null;
  try {
    models =
      status.downloadable && source !== "folder"
        ? await downloadOnDeviceModels()
        : await installOnDeviceModelsFromFolder();
  } catch (error) {
    stop();
    refresh();
    const code = codeOf(error);
    if (code === "cancelled" || cancelRequested) return (backToIdle(), false);
    const after = await loadOnDeviceStatus().then(
      (fresh) => fresh.models,
      () => undefined,
    );
    fail("downloading", code, downloadLeftover(before, after) ?? undefined);
    return false;
  }
  stop();
  set({ download: null });
  refresh();
  // Choix du dossier annulé.
  if (models === null) return (backToIdle(), false);
  return true;
}

async function tune(): Promise<void> {
  set({ phase: "tuning", measuring: null });
  const stop = poll(async () => {
    const result = await transcriptionCommands.onDeviceCommissionProgress();
    if (result.status === "ok") set({ measuring: result.data });
  }, 1000);
  let result;
  try {
    result = await runOnDeviceCommissioning();
  } catch (error) {
    stop();
    const code = codeOf(error);
    if (code === "cancelled" || cancelRequested) return backToIdle();
    return fail("tuning", code);
  }
  stop();
  bound.queryClient?.setQueryData(ON_DEVICE_COMMISSIONING_QUERY_KEY, result);
  refresh();
  const refusal = launchRefusal(result);
  if (refusal) return fail("tuning", refusal);
  const profile = (result.profile as Profile | null) ?? null;
  const stored = await getStoredSettingValues();
  const switchDecision = decideSwitchAfterInstall({
    profile,
    serverConfigured: bound.serverConfigured,
    alreadyOn: stored.values.stt_on_device === true,
  });
  if (switchDecision === "turn_on") {
    await setSettingValues({ stt_on_device: true });
  } else if (switchDecision === "turn_off") {
    await setSettingValues({ stt_on_device: false });
  }
  setOutcome({ profile, switchDecision });
  set({ phase: profile ? "ready" : "ineligible", measuring: null });
}

async function run(steps: "all" | "tuning", source?: "download" | "folder") {
  if (RUNNING.includes(useInstallStore.getState().phase)) return;
  cancelRequested = false;
  set({ error: null, download: null, measuring: null, outcome: EMPTY_OUTCOME });
  try {
    if (steps === "all") {
      if (!(await check())) return;
      if (!(await download(source))) return;
    }
    if (cancelRequested) return backToIdle();
    await tune();
  } catch (error) {
    // Une lecture d'état qui échoue entre deux étapes.
    const phase = useInstallStore.getState().phase;
    fail(
      phase === "downloading"
        ? "downloading"
        : phase === "tuning"
          ? "tuning"
          : "checking",
      codeOf(error),
    );
  }
}

/** Lance l'installation complète ; sans effet si une installation tourne. */
export function startOnDeviceInstall(options?: {
  source?: "download" | "folder";
}): Promise<void> {
  return run("all", options?.source);
}

/** Étape « tuning » seule : nouvelle mesure du poste. */
export function remeasureOnDevice(): Promise<void> {
  return run("tuning");
}

async function cancelOnDeviceInstall(): Promise<void> {
  const phase = useInstallStore.getState().phase;
  if (!RUNNING.includes(phase)) return;
  cancelRequested = true;
  if (phase === "downloading") {
    await transcriptionCommands.onDeviceCancelInstall();
  } else if (phase === "tuning") {
    await cancelOnDeviceCommissioning();
  }
}

/** « Utiliser ce poste » : allume l'interrupteur et efface l'offre. */
export async function acceptOnDeviceOffer(): Promise<void> {
  await setSettingValues({ stt_on_device: true });
  setOutcome({ switchDecision: null });
}

/** « Garder mon serveur » : l'offre est effacée, l'interrupteur inchangé. */
export function dismissOnDeviceOffer(): void {
  setOutcome({ switchDecision: null });
}

export function useOnDeviceInstall(): {
  phase: OnDeviceInstallPhase;
  progress: number;
  start(): Promise<void>;
  cancel(): Promise<void>;
  error: OnDeviceInstallError | null;
} {
  const queryClient = useQueryClient();
  const { serverConfigured } = useUsableTranscription();
  useEffect(() => {
    bindOnDeviceInstall({ queryClient, serverConfigured });
  }, [queryClient, serverConfigured]);
  const phase = useInstallStore((state) => state.phase);
  const error = useInstallStore((state) => state.error);
  const download = useInstallStore((state) => state.download);
  const measuring = useInstallStore((state) => state.measuring);
  return {
    phase,
    progress: composeInstallProgress({ phase, download, measuring }),
    start: () => startOnDeviceInstall(),
    cancel: cancelOnDeviceInstall,
    error,
  };
}

export function useOnDeviceInstallDetail(): {
  download: Progress | null;
  measuring: Measuring | null;
  outcome: OnDeviceInstallOutcome;
} {
  const download = useInstallStore((state) => state.download);
  const measuring = useInstallStore((state) => state.measuring);
  const outcome = useInstallStore((state) => state.outcome);
  return { download, measuring, outcome };
}
