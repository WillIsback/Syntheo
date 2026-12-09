import { Trans } from "@lingui/react/macro";

import { SttAdvanced } from "./advanced";
import { TranscriptionLanguageWarningToast } from "./language-warning";
import { OnDeviceCard } from "./on-device-card";
import { OnDevicePolicyNotice } from "./on-device-policy-notice";
import { SttServerCard } from "./server-card";

import { AdvancedSection } from "~/settings/ai/shared/advanced-section";
import { SettingsPageTitle } from "~/settings/page-title";

// Réglages ouverts par une demande de focus vers « Avancé ».
const ADVANCED_SETTING_IDS = [
  "stt-server",
  "stt-protocol",
  "stt-model",
] as const;

export function STT() {
  return (
    <div className="flex flex-col gap-[26px]">
      <SettingsPageTitle
        title={<Trans>Transcription</Trans>}
        lede={
          <Trans>
            The server that turns speech into text during your meetings. Audio
            is never written to disk.
          </Trans>
        }
      />
      <TranscriptionLanguageWarningToast />
      <OnDevicePolicyNotice />
      <OnDeviceCard />
      <SttServerCard />
      <AdvancedSection settingIds={ADVANCED_SETTING_IDS}>
        <SttAdvanced />
      </AdvancedSection>
    </div>
  );
}
