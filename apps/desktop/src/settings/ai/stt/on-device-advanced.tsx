import { Trans, useLingui } from "@lingui/react/macro";

import type { Probe, Profile } from "@syntheo/plugin-transcription";

import { useLabels } from "./on-device-labels";

import { formatSize } from "~/settings/ai/stt/format-size";
import {
  describeOnDeviceError,
  isModelsUpdate,
  launchRefusal,
  useOnDeviceCommissioning,
  useOnDeviceStatus,
} from "~/stt/on-device";
import {
  remeasureOnDevice,
  startOnDeviceInstall,
  useOnDeviceInstallDetail,
} from "~/stt/on-device-install";

// « Avancé » de « Sur ce poste » (0.9.0) : le détail technique que la carte
// ne montre plus (raisons de refus, état des modèles, installation depuis un
// dossier, mesure retenue, refus de lancement, conseil d'alimentation).

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px] disabled:opacity-60";

function ProbeVerdict({ probe }: { probe: Probe }) {
  const { t } = useLingui();
  const labels = useLabels();
  const verdict = probe.verdict;
  let text: string;
  switch (verdict.kind) {
    case "propose":
      text = t`This computer can transcribe your meetings on its own: ${labels.profile[verdict.profile]}.`;
      break;
    case "propose_degraded":
      text = t`This computer can transcribe with a reduced profile: ${labels.profile[verdict.profile]}.`;
      break;
    case "refuse":
      text = t`This computer is not eligible: ${verdict.reasons.map((r) => labels.refusal[r]).join(", ")}.`;
      break;
    case "interrupted":
      text = t`The test was interrupted by a recording. Run it again.`;
      break;
  }
  return (
    <div data-testid="on-device-verdict" className="flex flex-col gap-1">
      <p className="text-[13px]">{text}</p>
      {probe.powerAdvice ? (
        <p className="text-muted-foreground text-[13px]">
          <Trans>
            The computer is on battery or in power saving mode: plug it in or
            switch to performance mode, then run the test again.
          </Trans>
        </p>
      ) : null}
    </div>
  );
}

export function OnDeviceAdvanced() {
  const { t, i18n } = useLingui();
  const size = (bytes: number) => formatSize(bytes, i18n.locale);
  const status = useOnDeviceStatus();
  const { outcome } = useOnDeviceInstallDetail();
  const installed =
    !!status.data?.companion && status.data.models.kind === "installed";
  const commissioning = useOnDeviceCommissioning(installed);
  const profileLabels = useLabels().profile;

  if (!status.data?.allowed || !status.data.companion) return null;
  const { models, downloadable } = status.data;
  const measured = commissioning.data;
  const refusal = launchRefusal(measured);

  return (
    <div className="flex flex-col gap-2.5 pt-2">
      {outcome.probe ? <ProbeVerdict probe={outcome.probe} /> : null}

      <p className="text-[13px]">
        {models.kind === "installed"
          ? t`Models installed (${size(models.totalBytes)}).`
          : models.kind === "partial" && isModelsUpdate(models)
            ? t`A model update is available (${size(models.totalBytes - models.presentBytes)} to download).`
            : models.kind === "partial"
              ? models.resumable && downloadable
                ? t`Download interrupted: ${size(models.presentBytes)} of ${size(models.totalBytes)} downloaded. You can resume it.`
                : t`Models partly installed: ${size(models.presentBytes)} of ${size(models.totalBytes)}.`
              : t`The transcription models (${size(models.totalBytes)}) are not installed yet.`}
      </p>

      {models.kind !== "installed" ? (
        <>
          <div>
            <button
              type="button"
              className={BUTTON}
              onClick={() => void startOnDeviceInstall({ source: "folder" })}
            >
              <Trans>Install from a folder…</Trans>
            </button>
          </div>
          <p className="text-muted-foreground text-[12px]">
            {downloadable ? (
              <Trans>
                Each file is checked against the version expected by this
                application before it is put in place. Without network access,
                install them from a folder that contains them.
              </Trans>
            ) : (
              <Trans>
                Choose the folder that contains the model files. Each file is
                checked against the version expected by this application before
                it is put in place.
              </Trans>
            )}
          </p>
        </>
      ) : (
        <>
          <p className="text-[13px]" data-testid="on-device-advanced-measure">
            {measured?.profile
              ? t`Measured: ${profileLabels[measured.profile as Profile]}.`
              : refusal
                ? describeOnDeviceError(refusal)
                : measured
                  ? t`Measured: this computer is too slow for live transcription.`
                  : t`This computer has not been measured yet.`}
          </p>
          <div>
            <button
              type="button"
              className={BUTTON}
              onClick={() => void remeasureOnDevice()}
            >
              <Trans>Measure again</Trans>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
