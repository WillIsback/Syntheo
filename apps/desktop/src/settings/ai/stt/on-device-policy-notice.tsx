import { Trans } from "@lingui/react/macro";
import { useEffect, useState } from "react";

import { useSetSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import { useOnDeviceStatus } from "~/stt/on-device";

/**
 * Source choisie mais interdite par l'organisation (revue 685, constat 5) :
 * jamais de retour silencieux au serveur. La case est décochée et la
 * personne est prévenue.
 */
export function OnDevicePolicyNotice() {
  const status = useOnDeviceStatus();
  const { stt_on_device } = useConfigValues(["stt_on_device"] as const);
  const setSettings = useSetSettingValues();
  const [shown, setShown] = useState(false);
  const forbidden = status.data?.allowed === false && !!stt_on_device;
  useEffect(() => {
    if (forbidden) {
      setShown(true);
      setSettings({ stt_on_device: false });
    }
  }, [forbidden, setSettings]);
  if (!shown) return null;
  return (
    <p
      data-testid="on-device-policy-notice"
      role="status"
      className="bg-alert text-alert-foreground rounded-md px-3 py-2 text-[13px]"
    >
      <Trans>
        Transcription on this computer is disabled by your administrator;
        transcription now goes through the server.
      </Trans>
    </p>
  );
}
