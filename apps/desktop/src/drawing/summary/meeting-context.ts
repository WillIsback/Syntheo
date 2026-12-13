// Note et transcription de la séance pour une nouvelle passe « mise au
// propre » lancée depuis la synthèse (« Régénérer », « Réessayer »).
import { commands as transcriptionCommands } from "@syntheo/plugin-transcription";

import type { MeetingContext } from "./figure-actions";

import { modelReadsImages } from "~/ai/model-reads-images";
import { resolveSummaryLanguage } from "~/services/enhancer/summary-language";
import { loadSessionContentSnapshot } from "~/session/content-queries";
import { getStoredSettingValues } from "~/settings/queries";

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
  // Spec § 12.3 : langue de la synthèse et lecture des images, comme pour
  // la passe lancée avec la synthèse ; des réglages illisibles n'empêchent
  // pas la passe.
  const settings = await getStoredSettingValues().catch(() => null);
  const [language, readsImages] = settings
    ? await Promise.all([
        resolveSummaryLanguage(
          settings.values,
          segments.map((segment) => segment.text),
        ).catch(() => undefined),
        modelReadsImages(settings.values).catch(() => false),
      ])
    : [undefined, false];
  return {
    note: snapshot.rawMarkdown,
    language,
    readsImages,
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
