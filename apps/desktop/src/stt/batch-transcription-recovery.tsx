import { useEffect, useRef, useState } from "react";

import type { TranscriptionSession } from "@syntheo/plugin-transcription";
import { useMountEffect } from "@syntheo/ui/hooks/use-mount-effect";

import { getEnhancerService } from "~/services/enhancer";
import { useSession } from "~/session/queries";
import {
  AGENT_IMPORT_INTERRUPTED_MESSAGE,
  clearImportPending,
  listPendingImports,
  recordTranscriptionFailure,
} from "~/session/transcription-failure";
import {
  acknowledgeCompletedBatch,
  recoverRunningBatchSessions,
} from "~/store/zustand/listener/general-batch";
import { listenerStore } from "~/store/zustand/listener/instance";
import { notifyResumedImportAbandoned } from "~/stt/audio-import-feedback";
import { parseBatchResumeContext } from "~/stt/batch-resume-context";
import { recoverInterruptedImports } from "~/stt/interrupted-imports";
import {
  agentImportOwnsSummary,
  isAgentImportMeeting,
  markResumeStarted,
  publishResumableSessions,
  settleResumedTranscription,
} from "~/stt/resumed-transcriptions";
import { isStoppedTranscriptionError, useRunBatch } from "~/stt/useRunBatch";
import { useSTTConnection } from "~/stt/useSTTConnection";

export function BatchTranscriptionRecovery() {
  const [resumable, setResumable] = useState<TranscriptionSession[]>([]);

  useMountEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    let listed: string[] = [];

    void recoverRunningBatchSessions(listenerStore.getState, (sessions) => {
      listed = sessions.map((session) => session.session_id);
      if (active) setResumable(sessions);
    })
      .then((dispose) => {
        // Issue 817 : le worker d'import attend cette liste pour savoir si la
        // transcription de sa tâche est reprise. Seul un montage encore actif
        // la publie : démonté, il ne montera pas les reprises listées, et le
        // montage suivant ne les liste plus (déjà prises).
        if (active) publishResumableSessions(listed);
        if (!active) {
          dispose();
          return;
        }
        stop = dispose;
        // Après la liste du natif : un import qu'il reprend n'est pas
        // interrompu (issue 714).
        void recoverInterruptedImports((sessionId) =>
          Boolean(listenerStore.getState().batch[sessionId]),
        ).catch((error) => {
          console.error(
            "[listener] failed to recover interrupted imports",
            error,
          );
        });
      })
      .catch((error) => {
        if (active) publishResumableSessions([]);
        console.error("[listener] failed to recover batch sessions", error);
      });

    return () => {
      active = false;
      stop?.();
    };
  });

  return (
    <>
      {resumable.map((session) => (
        <ResumeBatchTranscription key={session.session_id} session={session} />
      ))}
    </>
  );
}

function ResumeBatchTranscription({
  session,
}: {
  session: TranscriptionSession;
}) {
  const sessionId = session.session_id;
  const record = useSession(sessionId);
  const runBatch = useRunBatch(sessionId);
  // Issue 795 : la reprise prend fournisseur et modèle dans la session, mais
  // l'adresse et la clé dans la connexion. Au premier rendu, les réglages lus
  // en direct sont encore « en chargement » (packages/db-react) : la reprise
  // attend qu'ils soient chargés et appelle le runBatch du dernier rendu.
  const { isLoading: connectionLoading } = useSTTConnection();
  const runBatchRef = useRef(runBatch);
  useEffect(() => {
    runBatchRef.current = runBatch;
  }, [runBatch]);
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !record || connectionLoading) return;
    const context = parseBatchResumeContext(session.resume_context);
    if (!context || !session.provider || !session.model) {
      // Issue 817 : rien à reprendre ; le worker d'un import d'agent ne doit
      // pas attendre une issue qui ne viendra pas.
      settleResumedTranscription(
        sessionId,
        new Error(AGENT_IMPORT_INTERRUPTED_MESSAGE),
      );
      return;
    }
    started.current = true;
    markResumeStarted(sessionId);

    void runBatchRef
      .current(session.file_path, {
        promotion: { scope: context.promotion },
        resume: { provider: session.provider, model: session.model },
      })
      .then(async () => {
        // Issue 817 : la synthèse d'un import d'agent revient à son worker,
        // qui attend son issue. Lu avant de le prévenir, pour qu'une seule
        // des deux voies la lance.
        const ownedByAgentImport = await agentImportOwnsSummary(
          sessionId,
        ).catch(() => false);
        settleResumedTranscription(sessionId);
        if (ownedByAgentImport) return;
        // Comme useUploadFile : une erreur du résumé n'est pas un échec de la
        // transcription, qui est déjà enregistrée.
        await getEnhancerService()
          ?.queueAutoEnhanceIfSummaryEmpty(sessionId)
          .catch((error: unknown) => {
            console.error("[listener] failed to queue auto summary", error);
          });
      })
      .catch(async (error) => {
        settleResumedTranscription(sessionId, error);
        if (isStoppedTranscriptionError(error)) return;
        const message = error instanceof Error ? error.message : String(error);
        console.error("[listener] failed to resume batch transcription", {
          sessionId,
          error: message,
        });
        // Issue 531 : le résultat gardé côté natif n'est plus repris à chaque
        // lancement. La note affiche l'échec, sans relance comme l'onglet
        // Transcription, et un toast le signale une fois.
        listenerStore.getState().handleBatchFailed(sessionId, message);
        await acknowledgeCompletedBatch(sessionId);
        // Gardé dans la note, comme un import direct (issue 559), pour un
        // import par l'interface seulement (marqueur « import en cours ») :
        // l'échec d'un import d'agent est écrit par son worker.
        const pending = await listPendingImports().catch(() => []);
        if (pending.some((item) => item.sessionId === sessionId)) {
          await recordTranscriptionFailure(sessionId, error).catch(
            (persistError: unknown) => {
              console.error(
                "[listener] failed to record resumed import failure",
                persistError,
              );
            },
          );
        }
        // Un seul signal pour un import d'agent : l'avis de sa note
        // (issue 861).
        const agentImport = await isAgentImportMeeting(sessionId).catch(
          () => false,
        );
        if (agentImport) return;
        notifyResumedImportAbandoned({
          sessionId,
          name: fileName(session.file_path) ?? (record.title || null),
          error,
        });
      })
      // Issue 822 : succès, échec ou arrêt, comme useUploadFile, le marqueur
      // « import en cours » est retiré ; sinon le lancement suivant annonce
      // l'import interrompu alors que la reprise a abouti.
      .finally(() =>
        clearImportPending(sessionId).catch((error: unknown) => {
          console.error("[listener] failed to clear import pending", error);
        }),
      );
  }, [connectionLoading, record, session, sessionId]);

  return null;
}

function fileName(path: string): string | null {
  return path.split(/[\\/]/).pop() || null;
}
