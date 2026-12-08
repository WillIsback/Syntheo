import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import type { Profile } from "@syntheo/plugin-transcription";

import { OnDeviceSteps } from "./on-device-steps";
import { OnDeviceSwitch } from "./on-device-switch";

import { ServerCard } from "~/settings/ai/shared/server-card";
import { formatSize } from "~/settings/ai/stt/format-size";
import { useSetSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import {
  describeOnDeviceError,
  describeOnDeviceErrorAfterColon,
  launchRefusal,
  useOnDeviceCommissioning,
  useOnDeviceStatus,
} from "~/stt/on-device";
import {
  remeasureOnDevice,
  startOnDeviceInstall,
  useOnDeviceInstall,
  useOnDeviceInstallDetail,
} from "~/stt/on-device-install";
import {
  ineligibleReasonOf,
  installEntryOf,
} from "~/stt/on-device-install-logic";
import { useUsableTranscription } from "~/stt/usable-transcription";

// Carte « Sur ce poste » (0.9.0) : un bouton installe, trois étapes
// s'affichent pendant l'installation, puis un interrupteur. Le détail
// technique est dans « Avancé ». Masquée quand l'organisation interdit la
// source.

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px] disabled:opacity-60";
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-[13px] font-medium";

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="bg-accent text-accent-foreground rounded-full px-2.5 py-0.5 text-[13px] font-medium">
      {children}
    </span>
  );
}

export function OnDeviceCard() {
  const { t, i18n } = useLingui();
  const status = useOnDeviceStatus();
  const install = useOnDeviceInstall();
  const { download, outcome } = useOnDeviceInstallDetail();
  const { stt_on_device } = useConfigValues(["stt_on_device"] as const);
  const { serverConfigured } = useUsableTranscription();
  const setSettings = useSetSettingValues();
  const installedNow =
    !!status.data?.companion && status.data.models.kind === "installed";
  const commissioning = useOnDeviceCommissioning(installedNow);

  if (!status.data?.allowed) return null;
  const chosen = !!stt_on_device;
  const measured = commissioning.data ?? null;
  const entry = installEntryOf({
    status: status.data,
    commissioning: measured,
    onDeviceChosen: chosen,
  });
  const phase = install.phase;
  const running =
    phase === "checking" || phase === "downloading" || phase === "tuning";
  const start = () => void startOnDeviceInstall();
  const size = formatSize(status.data.models.totalBytes, i18n.locale);

  // Échec du dernier parcours (vérification, téléchargement ou réglage).
  let failure: ReactNode = null;
  if (phase === "failed" && install.error) {
    const { step, code, leftover } = install.error;
    failure = (
      <p className="text-destructive text-[13px]" role="alert">
        {step === "checking"
          ? t`The check was interrupted by a recording. Try again once it ends.`
          : step === "downloading"
            ? t`The models were not installed: ${describeOnDeviceErrorAfterColon(code, leftover)}`
            : t`Tuning did not complete: ${describeOnDeviceErrorAfterColon(code)}`}
      </p>
    );
  }

  let chip: ReactNode = null;
  let body: ReactNode;
  if (!status.data.companion) {
    body = (
      <>
        <p className="text-muted-foreground text-[13px]">
          <Trans>
            This version of Syntheo does not include transcription on this
            computer.
          </Trans>
        </p>
        {chosen ? (
          <p
            data-testid="on-device-missing"
            role="alert"
            className="bg-alert text-alert-foreground rounded-md px-3 py-2 text-[13px]"
          >
            <Trans>
              This computer is chosen for transcription, but this version of
              Syntheo does not include transcription on this computer: live
              transcription is paused.
            </Trans>
          </p>
        ) : null}
      </>
    );
  } else if (running) {
    chip = <Chip>{t`Installing…`}</Chip>;
    body = (
      <OnDeviceSteps
        phase={phase}
        download={download}
        progress={install.progress}
        onCancel={() => void install.cancel()}
      />
    );
  } else if (
    entry === "ready" ||
    entry === "remeasure" ||
    entry === "blocked"
  ) {
    chip = <Chip>{chosen ? t`Active` : t`Installed`}</Chip>;
    const refusal = launchRefusal(measured);
    body = (
      <>
        {failure}
        {entry === "remeasure" ? (
          <div
            role="status"
            className="bg-alert text-alert-foreground flex flex-col gap-2 rounded-md px-3 py-2 text-[13px]"
          >
            <p>
              <Trans>
                Syntheo needs to tune itself again for this computer (about 2
                minutes).
              </Trans>
            </p>
            <div>
              <button
                type="button"
                className={BUTTON}
                onClick={() => void remeasureOnDevice()}
              >
                <Trans>Tune now</Trans>
              </button>
            </div>
          </div>
        ) : null}
        {refusal ? (
          <div className="flex flex-col gap-2">
            <p className="text-destructive text-[13px]" role="alert">
              {describeOnDeviceError(refusal)}
            </p>
            <div>
              <button
                type="button"
                className={BUTTON}
                onClick={() => void remeasureOnDevice()}
              >
                <Trans>Try again</Trans>
              </button>
            </div>
          </div>
        ) : null}
        <OnDeviceSwitch
          profile={(measured?.profile as Profile | null) ?? null}
          serverConfigured={serverConfigured}
        />
      </>
    );
  } else if (phase === "ineligible" || entry === "too_slow") {
    chip = <Chip>{t`Not possible here`}</Chip>;
    const reason = ineligibleReasonOf({
      probe: outcome.probe,
      commissioning: measured,
    });
    body = (
      <>
        <p className="text-[13px]">
          {reason === "disk"
            ? t`There is not enough free disk space on this computer (2 GB needed). Free some space, then try again.`
            : reason === "power"
              ? t`Plug this computer in, then try again: on battery it is too slow to transcribe on its own.`
              : t`This computer is not powerful enough to transcribe a meeting on its own.`}
        </p>
        <p className="text-muted-foreground text-[13px]">
          <Trans>Use a transcription server, below.</Trans>
        </p>
        <div>
          <button type="button" className={BUTTON} onClick={start}>
            <Trans>Try again</Trans>
          </button>
        </div>
      </>
    );
  } else if (phase === "failed" && install.error) {
    body = (
      <>
        {failure}
        <div>
          <button type="button" className={BUTTON} onClick={start}>
            <Trans>Try again</Trans>
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <p className="text-muted-foreground text-[13px]">
          <Trans>
            Transcription runs on this computer. Nothing leaves it, no server to
            set up.
          </Trans>
        </p>
        <div>
          <button type="button" className={PRIMARY} onClick={start}>
            {entry === "update" ? (
              <Trans>Update the models</Trans>
            ) : entry === "resume" ? (
              <Trans>Resume the installation</Trans>
            ) : (
              <Trans>Install on this computer</Trans>
            )}
          </button>
        </div>
        {entry === "install" ? (
          <p className="text-muted-foreground text-[13px]">
            {t`About ${size} to download, a few minutes.`}
          </p>
        ) : null}
        {chosen ? (
          <div
            data-testid="on-device-missing"
            role="alert"
            className="bg-alert text-alert-foreground flex flex-col gap-2 rounded-md px-3 py-2 text-[13px]"
          >
            <p>
              {entry === "update" ? (
                <Trans>
                  This computer is chosen for transcription, but its models need
                  an update: live transcription is paused.
                </Trans>
              ) : (
                <Trans>
                  This computer is chosen for transcription, but its models are
                  not installed: live transcription is paused.
                </Trans>
              )}
            </p>
            <div>
              <button
                type="button"
                className={BUTTON}
                onClick={() => setSettings({ stt_on_device: false })}
              >
                <Trans>Go back to the server</Trans>
              </button>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <ServerCard title={<Trans>On this computer</Trans>} status={chip}>
      <div
        data-setting-id="stt-on-device-module"
        className="flex flex-col gap-2.5"
      >
        {body}
      </div>
    </ServerCard>
  );
}
