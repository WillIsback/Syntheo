import { t } from "@lingui/core/macro";
import type { RefObject } from "react";
import { useCallback } from "react";

import { TranscriptViewer } from "./renderer";
import { BatchState } from "./screens/batch";
import { TranscriptEmptyState } from "./screens/empty";
import { LiveTranscriptStatusNotice } from "./screens/interrupted";
import { TranscriptListeningState } from "./screens/listening";
import { useTranscriptScreen } from "./state";

import { useIncompleteCapture } from "~/stt/capture-result";
import { useListener } from "~/stt/contexts";
import { formatInterruptions } from "~/stt/interruptions";
import { useListeningUnfinished } from "~/stt/listening-unfinished";
import { useUploadFile } from "~/stt/useUploadFile";

export function Transcript({
  sessionId,
  scrollRef,
  editMode = false,
  onEditModeChange,
  scrollControlsSlot,
}: {
  sessionId: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  editMode?: boolean;
  onEditModeChange?: (editMode: boolean) => void;
  scrollControlsSlot?: HTMLElement | null;
}) {
  return (
    <TranscriptContent
      scrollControlsSlot={scrollControlsSlot}
      key={sessionId}
      sessionId={sessionId}
      scrollRef={scrollRef}
      editMode={editMode}
      onEditModeChange={onEditModeChange}
    />
  );
}

function TranscriptContent({
  sessionId,
  scrollRef,
  editMode,
  onEditModeChange,
  scrollControlsSlot,
}: {
  sessionId: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  editMode: boolean;
  onEditModeChange?: (editMode: boolean) => void;
  scrollControlsSlot?: HTMLElement | null;
}) {
  const screen = useTranscriptScreen({ sessionId });
  const incompleteCapture = useIncompleteCapture(sessionId);
  const { uploadAudio, uploadTranscript } = useUploadFile(sessionId);
  const listeningUnfinished = useListeningUnfinished(sessionId);
  // Pas d'import pendant une écoute inachevée (issue 969), ni tant qu'une
  // ligne de transcription existe, même sans mot écrit (issue 975) : le
  // menu ••• suit la même règle.
  const importBlocked =
    listeningUnfinished ||
    (screen.kind === "empty" && screen.hasTranscriptRows);
  const stopTranscription = useListener((state) => state.stopTranscription);
  const handleStopTranscription = useCallback(() => {
    void stopTranscription(sessionId);
  }, [sessionId, stopTranscription]);

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {incompleteCapture && (
        <div
          role="status"
          data-incomplete-capture-banner
          className="border-chart-3/30 bg-chart-3/10 text-foreground shrink-0 border-b px-4 py-2 text-sm"
        >
          {incompleteCapture.interruptions?.length
            ? `${formatInterruptions(incompleteCapture.interruptions)}.`
            : t`This transcription is incomplete.`}
        </div>
      )}
      {/* Les écrans occupent la hauteur restante sous le bandeau : en `h-full`
          sans ce conteneur, la vue débordait de la hauteur du bandeau et sa
          fin (la dernière ligne transcrite) passait sous le bord (issue 434). */}
      <div
        data-transcript-screen
        className="relative flex min-h-0 flex-1 flex-col"
      >
        {screen.kind === "running_batch" && (
          <TranscriptEmptyState
            isBatching
            percentage={screen.percentage}
            phase={screen.phase}
            onStopTranscription={
              screen.phase === "importing" ? undefined : handleStopTranscription
            }
          />
        )}
        {screen.kind === "batch_fallback" && (
          <BatchState
            requestedLiveTranscription={screen.requestedLiveTranscription}
          />
        )}
        {screen.kind === "listening" && (
          <TranscriptListeningState status={screen.status} />
        )}
        {screen.kind === "empty" && (
          <TranscriptEmptyState
            isBatching={false}
            error={screen.error}
            onUploadAudio={importBlocked ? undefined : uploadAudio}
            onUploadTranscript={importBlocked ? undefined : uploadTranscript}
          />
        )}
        {screen.kind === "ready" && (
          <TranscriptViewer
            transcriptIds={screen.transcriptIds}
            liveSegments={screen.liveSegments}
            currentActive={screen.currentActive}
            captureGeneration={screen.captureGeneration}
            scrollRef={scrollRef}
            scrollControlsSlot={scrollControlsSlot}
            editMode={editMode && !screen.currentActive}
            onEditModeChange={
              screen.currentActive ? undefined : onEditModeChange
            }
            footer={
              screen.currentActive ? (
                <LiveTranscriptStatusNotice
                  interrupted={screen.liveTranscriptInterrupted}
                />
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
}
