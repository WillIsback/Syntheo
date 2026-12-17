// Note et transcription de la séance pour une nouvelle passe « mise au
// propre » lancée depuis la synthèse (« Régénérer », « Réessayer »).
import { commands as transcriptionCommands } from "@syntheo/plugin-transcription";

import type { MeetingContext } from "./figure-actions";

import { resolveSummaryLanguage } from "~/services/enhancer/summary-language";
import { getStoredNoteMarkdown } from "~/session/components/note-input/header-shared";
import { loadSessionContentSnapshot } from "~/session/content-queries";
import { getStoredSettingValues } from "~/settings/queries";
import { noteMarkdownWithSketches } from "~/store/zustand/ai-task/task-configs/enhance-transform";

export async function loadMeetingContext(
  sessionId: string,
): Promise<MeetingContext> {
  const snapshot = await loadSessionContentSnapshot(sessionId, {
    includeTranscriptWords: false,
  });
  if (!snapshot) return { note: "", transcripts: [] };
  const rendered = await transcriptionCommands.renderSessionTranscript({
    session_id: sessionId,
    self_human_id: snapshot.ownerUserId || null,
  });
  const segments =
    rendered.status === "ok" && rendered.data ? rendered.data.segments : [];
  const startedAt = snapshot.transcripts.reduce<number | null>(
    (min, transcript) =>
      min === null
        ? transcript.started_at
        : Math.min(min, transcript.started_at),
    null,
  );
  // Spec § 12.3 : langue de la synthèse, comme pour la passe lancée avec
  // elle ; des réglages illisibles n'empêchent pas la passe.
  const settings = await getStoredSettingValues().catch(() => null);
  const language = settings
    ? await resolveSummaryLanguage(
        settings.values,
        segments.map((segment) => segment.text),
      ).catch(() => undefined)
    : undefined;
  return {
    // Issue 987 : la note telle que l'import l'envoie, croquis décrits.
    note: await noteMarkdownWithSketches(sessionId, snapshot).catch(
      () => snapshot.rawMarkdown,
    ),
    language,
    transcripts: segments.length
      ? [
          {
            segments: segments.map((segment) => ({
              speaker: segment.speaker_label,
              text: segment.text,
              startMs: segment.start_ms,
            })),
            startedAt,
            endedAt: null,
            nowMs: null,
          },
        ]
      : [],
  };
}

/** Synthèse actuelle en Markdown (« Illustrer », lot 11) ; vide si absente. */
export async function loadSummaryMarkdown(
  sessionId: string,
  enhancedNoteId: string,
): Promise<string> {
  const snapshot = await loadSessionContentSnapshot(sessionId, {
    includeTranscriptWords: false,
  });
  const note = snapshot?.enhancedNotes.find((n) => n.id === enhancedNoteId);
  return note ? getStoredNoteMarkdown(note.content) : "";
}
