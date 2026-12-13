import {
  isLLMKeyMissing,
  type LLMConnectionStatus,
  useLLMConnection,
} from "~/ai/hooks/useLLMConnection";
import { useConfigValues } from "~/shared/config";
import {
  isOnDeviceInstallable,
  useOnDeviceCommissioning,
  useOnDeviceStatus,
} from "~/stt/on-device";
import { useOnDeviceInstall } from "~/stt/on-device-install";
import {
  installEntryOf,
  type OnDeviceInstallPhase,
} from "~/stt/on-device-install-logic";
import {
  type UsableTranscription,
  useUsableTranscription,
} from "~/stt/usable-transcription";

// Seule règle « prête / à régler » de l'accueil (0.9.0, story 7), partagée
// par l'écran de fin de l'accueil, le bandeau de l'accueil principal et la
// carte « Trois réglages ».

export type SetupItemState =
  | "loading"
  | "ready"
  | "installing"
  | "to_set_up"
  | "hidden";

export function resolveSetupReadiness(input: {
  transcription: UsableTranscription;
  installPhase: OnDeviceInstallPhase;
  llm: LLMConnectionStatus;
  llmReady: boolean;
}): {
  transcription: SetupItemState;
  transcriptionNeedsKey: boolean;
  synthesis: SetupItemState;
  synthesisNeedsKey: boolean;
} {
  const { transcription, installPhase, llm, llmReady } = input;
  const transcriptionState: SetupItemState = transcription.isLoading
    ? "loading"
    : transcription.usable
      ? "ready"
      : installPhase === "checking" ||
          installPhase === "downloading" ||
          installPhase === "tuning"
        ? "installing"
        : "to_set_up";
  const synthesis: SetupItemState =
    llm.status === "pending" && llm.reason === "managed_disabled"
      ? "hidden"
      : llm.status === "pending" && llm.reason === "settings_loading"
        ? "loading"
        : llmReady
          ? "ready"
          : "to_set_up";
  // Serveur sans clé que la sonde voit refuser (issue 939) : l'action mène
  // à la saisie de la clé, pas à l'adresse.
  const synthesisNeedsKey = isLLMKeyMissing(llm);
  return {
    transcription: transcriptionState,
    // Même règle pour la transcription par serveur (issue 943).
    transcriptionNeedsKey:
      transcriptionState === "to_set_up" && transcription.serverKeyMissing,
    synthesis,
    synthesisNeedsKey,
  };
}

export function useSetupReadiness(): {
  transcription: SetupItemState;
  transcriptionNeedsKey: boolean;
  synthesis: SetupItemState;
  synthesisNeedsKey: boolean;
  canInstallOnDevice: boolean;
} {
  const transcription = useUsableTranscription();
  const { phase } = useOnDeviceInstall();
  const { conn, status: llm } = useLLMConnection();
  const status = useOnDeviceStatus();
  const installed =
    !!status.data?.companion && status.data.models.kind === "installed";
  const commissioning = useOnDeviceCommissioning(installed);
  const { stt_on_device } = useConfigValues(["stt_on_device"] as const);
  const entry = installEntryOf({
    status: status.data,
    commissioning: commissioning.data,
    onDeviceChosen: !!stt_on_device,
  });
  return {
    ...resolveSetupReadiness({
      transcription,
      installPhase: phase,
      llm,
      llmReady: conn !== null,
    }),
    canInstallOnDevice:
      isOnDeviceInstallable(status.data) &&
      (entry === "install" || entry === "resume" || entry === "update"),
  };
}
