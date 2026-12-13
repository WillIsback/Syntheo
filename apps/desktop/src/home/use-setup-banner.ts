import { useMemo } from "react";

import { type HomeSetupBanner, homeSetupBannerOf } from "./setup-banner";

import { openServerWizard } from "~/settings/ai/wizard/open";
import { requestSettingFocus } from "~/settings/setting-focus";
import { useConfigValues } from "~/shared/config";
import { useTabs } from "~/store/zustand/tabs";
import { useOnDeviceCommissioning, useOnDeviceStatus } from "~/stt/on-device";
import { remeasureOnDevice, useOnDeviceInstall } from "~/stt/on-device-install";
import { installEntryOf } from "~/stt/on-device-install-logic";
import type { UsableTranscription } from "~/stt/usable-transcription";

const KEY_STEP = { step: "key" } as const;

// Bandeau de l'accueil principal et son action (story 7).
export function useHomeSetupBanner(
  transcription: UsableTranscription,
  synthesisNeedsKey = false,
): HomeSetupBanner | null {
  const openNew = useTabs((state) => state.openNew);
  const { phase } = useOnDeviceInstall();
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
  const reason = homeSetupBannerOf({
    transcription,
    entry,
    phase,
    synthesisNeedsKey,
  });

  return useMemo(() => {
    if (!reason) return null;
    const openTranscription = () =>
      openNew({ type: "settings", state: { tab: "transcription" } });
    switch (reason) {
      case "no_transcription":
        return { reason, onAction: openTranscription };
      case "remeasure":
        return { reason, onAction: () => void remeasureOnDevice() };
      case "tuning":
        return { reason };
      // Tout droit à la clé, comme l'accueil de bienvenue (issue 949).
      case "transcription_key_missing":
        return { reason, onAction: () => openServerWizard("stt", KEY_STEP) };
      case "synthesis_key_missing":
        return { reason, onAction: () => openServerWizard("llm", KEY_STEP) };
      case "models_update":
      case "on_device_not_ready":
        return {
          reason,
          onAction: () => {
            requestSettingFocus("stt-on-device-module");
            openTranscription();
          },
        };
    }
  }, [reason, openNew]);
}
