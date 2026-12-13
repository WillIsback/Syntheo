import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { openServerWizard } from "~/settings/ai/wizard/open";
import {
  type SetupItemState,
  useSetupReadiness,
} from "~/shared/setup-readiness";
import { useOnDeviceInstall } from "~/stt/on-device-install";

// Fin de l'accueil (0.9.0, story 7) : ce qui manque avant la première
// réunion, transcription et synthèse, avec un bouton pour chacune. Rien de
// lourd ne part à l'affichage : l'installation attend un clic.

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px]";

function Row({
  label,
  state,
  progressLabel,
  action,
}: {
  label: ReactNode;
  state: SetupItemState;
  progressLabel: string;
  action: ReactNode;
}) {
  const { t } = useLingui();
  return (
    <li className="flex items-center justify-between gap-3 text-[13px]">
      <span className="font-medium">{label}</span>
      <span className="flex items-center gap-2">
        {state === "ready" ? (
          <span className="text-accent-foreground">
            {t({ message: "Ready", context: "setup status" })}
          </span>
        ) : state === "installing" ? (
          <span className="text-muted-foreground">{progressLabel}</span>
        ) : state === "to_set_up" ? (
          <>
            <span className="text-muted-foreground">{t`To set up`}</span>
            {action}
          </>
        ) : null}
      </span>
    </li>
  );
}

export function SetupStatus() {
  const { t, i18n } = useLingui();
  const readiness = useSetupReadiness();
  const install = useOnDeviceInstall();
  const percent = new Intl.NumberFormat(i18n.locale, {
    style: "percent",
  }).format(install.progress);
  const progressLabel = t`Installing… ${percent}`;
  const transcriptionAction =
    install.phase === "failed" ? (
      <button
        type="button"
        className={BUTTON}
        onClick={() => void install.start()}
      >
        <Trans>Try again</Trans>
      </button>
    ) : readiness.transcriptionNeedsKey ? (
      // Serveur sans clé qui en exige une (issue 943) : tout droit à la clé.
      <button
        type="button"
        className={BUTTON}
        onClick={() => openServerWizard("stt", { step: "key" })}
      >
        <Trans>Enter the key</Trans>
      </button>
    ) : readiness.canInstallOnDevice ? (
      <button
        type="button"
        className={BUTTON}
        onClick={() => void install.start()}
      >
        <Trans>Install on this computer</Trans>
      </button>
    ) : (
      <button
        type="button"
        className={BUTTON}
        onClick={() => openServerWizard("stt")}
      >
        <Trans>Set up</Trans>
      </button>
    );

  return (
    <div data-testid="setup-status" className="flex flex-col gap-1.5">
      <p className="text-[13px]">
        <Trans>Before your first meeting:</Trans>
      </p>
      <ul className="flex flex-col gap-1.5">
        <Row
          label={<Trans>Transcription</Trans>}
          state={readiness.transcription}
          progressLabel={progressLabel}
          action={transcriptionAction}
        />
        {readiness.synthesis === "hidden" ? null : (
          <Row
            label={<Trans>Synthesis</Trans>}
            state={readiness.synthesis}
            progressLabel={progressLabel}
            action={
              // Serveur sans clé qui en exige une (issue 939) : tout droit à
              // la clé.
              readiness.synthesisNeedsKey ? (
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => openServerWizard("llm", { step: "key" })}
                >
                  <Trans>Enter the key</Trans>
                </button>
              ) : (
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => openServerWizard("llm")}
                >
                  <Trans>Set up</Trans>
                </button>
              )
            }
          />
        )}
      </ul>
    </div>
  );
}
