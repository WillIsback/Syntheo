import { Trans } from "@lingui/react/macro";

import { TranscriptionLanguageWarningToast } from "./language-warning";
import { OnDeviceAdvanced } from "./on-device-advanced";
import { OnDeviceCard } from "./on-device-card";
import { OnDevicePolicyNotice } from "./on-device-policy-notice";
import { SttServerCard } from "./server-card";

import { SettingsPageTitle } from "~/settings/page-title";
import { isOnDeviceInstallable, useOnDeviceStatus } from "~/stt/on-device";

export function STT() {
  const status = useOnDeviceStatus();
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
      {isOnDeviceInstallable(status.data) ? (
        <details data-setting-id="stt-on-device-advanced">
          <summary className="cursor-pointer text-[13px] font-medium">
            <Trans>Advanced</Trans>
          </summary>
          <OnDeviceAdvanced />
        </details>
      ) : null}
    </div>
  );
}
