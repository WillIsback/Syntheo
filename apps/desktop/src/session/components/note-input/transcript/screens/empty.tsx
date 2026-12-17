import { t } from "@lingui/core/macro";

import { Square, WarningCircle, Waveform } from "@syntheo/ui/components/icons";
import { Button } from "@syntheo/ui/components/ui/button";
import { Spinner } from "@syntheo/ui/components/ui/spinner";
import { cn } from "@syntheo/utils";

import { formatRemainingTime, useRemainingSeconds } from "~/stt/batch-eta";

export function TranscriptEmptyState({
  isBatching,
  percentage,
  phase,
  error,
  onUploadAudio,
  onUploadTranscript,
  onStopTranscription,
}: {
  isBatching?: boolean;
  percentage?: number;
  phase?: "importing" | "transcribing";
  error?: string | null;
  onUploadAudio?: () => void;
  onUploadTranscript?: () => void;
  onStopTranscription?: () => void;
}) {
  const remainingSeconds = useRemainingSeconds(
    isBatching ? percentage : undefined,
  );

  if (error) {
    return (
      <div
        role="alert"
        className="flex h-full min-h-[400px] flex-col items-center justify-center px-6 text-center"
      >
        <WarningCircle
          aria-hidden
          className="text-muted-foreground mb-5 size-9 stroke-[1.5]"
        />
        <div className="mb-6 flex max-w-md flex-col gap-2">
          <p className="text-base font-medium">{t`Transcription failed`}</p>
          <p className="text-muted-foreground text-sm leading-relaxed">
            {error}
          </p>
        </div>
      </div>
    );
  }

  if (isBatching) {
    const hasProgress = typeof percentage === "number" && percentage > 0;

    return (
      <div
        role="status"
        className="flex h-full min-h-[400px] flex-col items-center justify-center px-6 text-center"
      >
        <div className="text-muted-foreground mb-5">
          <Spinner size={36} />
        </div>
        <div className={onStopTranscription ? "mb-6" : undefined}>
          <p className="text-base font-medium">
            {phase === "importing"
              ? t`Importing audio...`
              : t`Generating transcript...`}
          </p>
          {hasProgress && (
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed tabular-nums">
              {t`${Math.round((percentage ?? 0) * 100)}% complete`}
            </p>
          )}
          {hasProgress && remainingSeconds !== null && (
            <p
              data-remaining-time
              className="text-muted-foreground mt-1 text-sm leading-relaxed tabular-nums"
            >
              {formatRemainingTime(remainingSeconds)}
            </p>
          )}
        </div>
        {onStopTranscription && (
          <Button
            variant="outline"
            size="sm"
            className="gap-2"
            onClick={onStopTranscription}
          >
            <Square className="size-3" />
            {t`Stop transcription`}
          </Button>
        )}
      </div>
    );
  }

  // Issue 975 : l'invitation à téléverser n'apparaît qu'avec un bouton d'import.
  const canUpload = Boolean(onUploadAudio || onUploadTranscript);

  return (
    <div className="flex h-full min-h-[400px] flex-col items-center justify-center px-6 text-center">
      <Waveform
        aria-hidden
        className="text-muted-foreground mb-5 size-9 stroke-[1.5]"
      />
      <div className={cn("flex max-w-md flex-col gap-2", canUpload && "mb-6")}>
        <p className="text-base font-medium">{t`No transcript available`}</p>
        {canUpload && (
          <p className="text-muted-foreground text-sm leading-relaxed">
            {t`Upload media or a transcript file to populate this note.`}
          </p>
        )}
      </div>
      {canUpload && (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onUploadAudio && (
            <Button variant="outline" size="sm" onClick={onUploadAudio}>
              {t`Upload media`}
            </Button>
          )}
          {onUploadTranscript && (
            <Button variant="outline" size="sm" onClick={onUploadTranscript}>
              {t`Upload transcript`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
