import { Trans, useLingui } from "@lingui/react/macro";

import type { HomeSetupBanner } from "./setup-banner";

// Affichage du bandeau de l'accueil : la raison et, sauf pendant le réglage,
// un bouton.
export function HomeSetupBannerView({ banner }: { banner: HomeSetupBanner }) {
  const { t } = useLingui();
  const texts = {
    no_transcription: t`Transcription is not ready: you won't be able to record a meeting.`,
    remeasure: t`Syntheo needs to tune itself again for this computer (about 2 minutes).`,
    tuning: t`Syntheo is tuning transcription for this computer…`,
    models_update: t`The transcription models of this computer need an update`,
    on_device_not_ready: t`Transcription on this computer is not ready: you won't be able to record a meeting.`,
    transcription_key_missing: t`The transcription server needs a key: you won't be able to record a meeting.`,
    synthesis_key_missing: t`The summary server needs a key: your notes won't get a summary.`,
  } as const;
  const action =
    banner.reason === "tuning" ? null : banner.reason === "no_transcription" ? (
      <Trans>Set up transcription</Trans>
    ) : banner.reason === "remeasure" ? (
      <Trans>Tune now</Trans>
    ) : banner.reason === "transcription_key_missing" ||
      banner.reason === "synthesis_key_missing" ? (
      <Trans>Enter the key</Trans>
    ) : banner.reason === "models_update" ? (
      <Trans>Update the models</Trans>
    ) : (
      <Trans>Open</Trans>
    );

  return (
    <div
      role="status"
      data-home-setup-banner
      className="bg-alert text-alert-foreground flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px]"
    >
      <p>{texts[banner.reason]}</p>
      {action && banner.onAction ? (
        <button
          type="button"
          onClick={banner.onAction}
          className="border-alert-border hover:bg-background/40 rounded-md border px-2.5 py-1"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}
