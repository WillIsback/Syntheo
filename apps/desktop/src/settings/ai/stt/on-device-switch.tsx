import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  commands as transcriptionCommands,
  type Profile,
} from "@syntheo/plugin-transcription";
import { Switch } from "@syntheo/ui/components/ui/switch";

import { formatSize } from "~/settings/ai/stt/format-size";
import { useSetSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import {
  describeOnDeviceErrorAfterColon,
  isSingleStreamProfile,
  ON_DEVICE_STATUS_QUERY_KEY,
  useOnDeviceStatus,
} from "~/stt/on-device";
import {
  acceptOnDeviceOffer,
  dismissOnDeviceOffer,
  useOnDeviceInstallDetail,
} from "~/stt/on-device-install";

// Module installé : l'interrupteur « Transcrire sur ce poste », ce qu'il
// fait, ce que le profil mesuré transcrit, l'offre de remplacer le serveur
// après une installation, et « Désinstaller » avec sa confirmation.

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px] disabled:opacity-60";

export function OnDeviceSwitch({
  profile,
  serverConfigured,
}: {
  profile: Profile | null;
  serverConfigured: boolean;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const status = useOnDeviceStatus();
  const { stt_on_device } = useConfigValues(["stt_on_device"] as const);
  const setSettings = useSetSettingValues();
  const { outcome } = useOnDeviceInstallDetail();
  const [confirming, setConfirming] = useState(false);
  const on = !!stt_on_device;
  const totalBytes = status.data?.models.totalBytes ?? 0;

  const removing = useMutation({
    mutationFn: async () => {
      const result = await transcriptionCommands.onDeviceRemoveModels();
      if (result.status === "error") throw new Error(result.error);
      setSettings({ stt_on_device: false });
    },
    onSuccess: () => {
      setConfirming(false);
      void queryClient.invalidateQueries({
        queryKey: ON_DEVICE_STATUS_QUERY_KEY,
      });
    },
  });

  return (
    <div className="flex flex-col gap-2.5">
      <label className="flex items-center justify-between gap-3 text-[13px] font-medium">
        <Trans>Transcribe on this computer</Trans>
        <Switch
          aria-label={t`Transcribe on this computer`}
          checked={on}
          onCheckedChange={(checked) => setSettings({ stt_on_device: checked })}
        />
      </label>
      <p className="text-muted-foreground text-[13px]">
        {on
          ? t`Your meetings are transcribed here, without a server.`
          : serverConfigured
            ? t`Off: Syntheo uses your server.`
            : t`Off: no transcription until you turn it on or set up a server.`}
      </p>
      {on ? (
        <p className="text-muted-foreground text-[13px]">
          {serverConfigured
            ? t`Dictation uses your server.`
            : t`Dictation needs a transcription server.`}
        </p>
      ) : null}
      {profile ? (
        <p className="text-[13px]">
          {isSingleStreamProfile(profile)
            ? t`Only your microphone is transcribed: the people in your video calls will not be transcribed on this computer.`
            : t`You and the people in your video calls are transcribed.`}
        </p>
      ) : null}

      {outcome.switchDecision === "offer" && !on ? (
        <div
          role="group"
          className="bg-muted flex flex-col gap-2 rounded-md px-3 py-2 text-[13px]"
        >
          <p>
            <Trans>Use this computer instead of your server?</Trans>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className={BUTTON}
              onClick={() => void acceptOnDeviceOffer()}
            >
              <Trans>Use this computer</Trans>
            </button>
            <button
              type="button"
              className={BUTTON}
              onClick={dismissOnDeviceOffer}
            >
              <Trans>Keep my server</Trans>
            </button>
          </div>
        </div>
      ) : null}

      {confirming ? (
        <div
          role="group"
          className="flex flex-wrap items-center gap-1.5 text-[13px]"
        >
          <span>
            {t`Remove transcription from this computer (${formatSize(totalBytes, i18n.locale)})?`}
          </span>
          <button
            type="button"
            className={BUTTON}
            disabled={removing.isPending}
            onClick={() => removing.mutate()}
          >
            {/* Contexte propre : ailleurs, « Remove » se traduit « Supprimer ». */}
            {t({ message: "Remove", context: "uninstall transcription" })}
          </button>
          <button
            type="button"
            className={BUTTON}
            disabled={removing.isPending}
            onClick={() => setConfirming(false)}
          >
            <Trans>Cancel</Trans>
          </button>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground text-[13px] underline-offset-2 hover:underline"
            onClick={() => setConfirming(true)}
          >
            <Trans>Uninstall</Trans>
          </button>
        </div>
      )}
      {removing.error ? (
        <p className="text-destructive text-[13px]" role="alert">
          {t`The models were not removed: ${describeOnDeviceErrorAfterColon(removing.error.message)}`}
        </p>
      ) : null}
    </div>
  );
}
