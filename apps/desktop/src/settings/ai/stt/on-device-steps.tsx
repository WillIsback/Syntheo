import { Trans, useLingui } from "@lingui/react/macro";

import { CircleNotch } from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import { formatSize } from "~/settings/ai/stt/format-size";
import type { OnDeviceInstallPhase } from "~/stt/on-device-install-logic";

// Les trois étapes nommées de l'installation, une barre de progression
// globale et un seul « Annuler ».

const STEPS = ["checking", "downloading", "tuning"] as const;

export function OnDeviceSteps({
  phase,
  download,
  progress,
  onCancel,
}: {
  phase: OnDeviceInstallPhase;
  download: { doneBytes: number; totalBytes: number } | null;
  progress: number;
  onCancel: () => void;
}) {
  const { t, i18n } = useLingui();
  const size = (bytes: number) => formatSize(bytes, i18n.locale);
  const current = STEPS.indexOf(phase as (typeof STEPS)[number]);
  const labels: Record<(typeof STEPS)[number], string> = {
    checking: t`Check that this computer is suitable`,
    downloading:
      download && download.totalBytes > 0
        ? t`Download the transcription (${size(download.doneBytes)} of ${size(download.totalBytes)})`
        : t`Download the transcription`,
    tuning: t`Tune the transcription for this computer`,
  };
  const percent = Math.round(progress * 100);

  return (
    <div className="flex flex-col gap-2.5">
      <ol className="flex flex-col gap-1.5">
        {STEPS.map((step, index) => (
          <li
            key={step}
            aria-current={index === current ? "step" : undefined}
            className={cn([
              "flex items-center gap-2 text-[13px]",
              index > current && "text-muted-foreground",
              index === current && "font-medium",
            ])}
          >
            {index === current ? (
              <CircleNotch className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <span aria-hidden className="inline-block size-3.5 text-center">
                {index < current ? "✓" : "·"}
              </span>
            )}
            {labels[step]}
          </li>
        ))}
      </ol>
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full transition-[width] motion-reduce:transition-none"
          style={{ width: `${percent}%` }}
        />
      </div>
      <div>
        <button
          type="button"
          onClick={onCancel}
          className="border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px]"
        >
          <Trans>Cancel</Trans>
        </button>
      </div>
    </div>
  );
}
