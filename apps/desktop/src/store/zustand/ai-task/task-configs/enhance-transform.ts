import { json2md } from "@syntheo/editor/markdown";
import {
  commands as templateCommands,
  type Participant,
  type Segment,
  type Session,
  type Transcript,
} from "@syntheo/plugin-template";
import {
  commands as transcriptionCommands,
  type RenderedTranscriptSegment,
} from "@syntheo/plugin-transcription";

import type { TaskArgsMap, TaskArgsMapTransformed, TaskConfig } from ".";
import {
  collectImageReferences,
  type EnhanceImageContext,
  replaceNoteImages,
} from "./enhance-image-references";
import { collectEnhanceImages } from "./enhance-images";
import { meetingMemos } from "./enhance-memos";
import { noteImageAttachmentIds } from "./enhance-note-image-ids";
import {
  getMemoTemplateSections,
  isTemplateNewerThanMemo,
} from "./enhance-template-sections";

import { modelReadsImages } from "~/ai/model-reads-images";
import {
  listAttachmentDates,
  readAttachmentBytes,
} from "~/drawing/frame/attachment-io";
import { loadDrawingScene } from "~/drawing/frame/store";
import {
  loadNoteSketches,
  type NoteSketch,
  sketchesToCleanUp,
  sketchMarker,
} from "~/drawing/summary/note-sketches";
import { resolveSummaryLanguage } from "~/services/enhancer/summary-language";
import {
  loadSessionContentSnapshot,
  type SessionContentSnapshot,
} from "~/session/content-queries";
import { noteFingerprint } from "~/session/note-fingerprint";
import { formatSessionSourceAppsContext } from "~/session/source-apps";
import type { SettingValues } from "~/settings/schema";
import { parseDictionaryTermsJson } from "~/stt/keywords";
import {
  formatMeetingChatContext,
  loadMeetingChatRecords,
} from "~/stt/meeting-chat-records";
import { getTemplateById } from "~/templates/queries";

type TranscriptMeta = {
  id: string;
  startedAt: number;
  endedAt: number | null;
};

type SegmentPayload = {
  speaker_label: string;
  start_ms: number;
  end_ms: number;
  text: string;
  words: Array<{ text: string; start_ms: number; end_ms: number }>;
};

export const enhanceTransform: Pick<TaskConfig<"enhance">, "transformArgs"> = {
  transformArgs,
};

async function transformArgs(
  args: TaskArgsMap["enhance"],
  settingsValues: SettingValues,
): Promise<TaskArgsMapTransformed["enhance"]> {
  const { sessionId, templateId } = args;
  const snapshot = await loadSessionContentSnapshot(sessionId, {
    includeTranscriptWords: false,
  });
  if (!snapshot) {
    throw new Error(`Session ${sessionId} no longer exists`);
  }

  const meetingChatContext = formatMeetingChatContext(
    await loadMeetingChatRecords(sessionId),
  );
  const noteImages = await collectNoteImages(
    sessionId,
    snapshot,
    await modelReadsImages(settingsValues),
  );
  const sessionContext = getSessionContext(
    snapshot,
    meetingChatContext,
    noteImages.noteMarkdown,
    noteImages.memoMarkdown,
    noteImages.sketchNoteMarkdown,
  );
  const templateRecord = await loadTemplate(templateId);
  const preferTemplate = isTemplateNewerThanMemo(
    templateRecord?.updatedAt,
    snapshot.rawHeadingsUpdatedAt || snapshot.rawUpdatedAt,
  );
  const appliedSnapshot =
    snapshot.rawAppliedTemplate?.templateId === templateId
      ? snapshot.rawAppliedTemplate
      : null;
  const memoTemplateSections =
    templateId === snapshot.rawTemplateId
      ? getMemoTemplateSections(snapshot, templateRecord?.sections ?? [], {
          preferTemplate,
          appliedSnapshot,
          templateMissing: !templateRecord,
        })
      : null;
  let template: TaskArgsMapTransformed["enhance"]["template"] = templateRecord
    ? {
        title: templateRecord.title,
        description: templateRecord.description ?? null,
        sections: templateRecord.sections,
      }
    : null;
  if (memoTemplateSections?.length) {
    template = {
      title: templateRecord?.title ?? "Meeting memo",
      description: templateRecord?.description ?? null,
      sections: memoTemplateSections,
    };
  }
  const formatOverride = getFormatOverride(settingsValues, templateId);
  const segments = await getTranscriptSegments(snapshot);
  const transcripts = formatTranscripts(
    segments,
    sessionContext.transcriptsMeta,
  );
  const transcriptTexts = transcripts.flatMap((transcript) =>
    transcript.segments.map((segment) => segment.text),
  );
  const language = await resolveSummaryLanguage(
    settingsValues,
    transcriptTexts,
  );
  localizeAnonymousSpeakers(transcripts, language);
  const templateSectionCount = template?.sections.length ?? 0;
  const policyResult = await templateCommands.summaryLengthPolicy({
    transcript_texts: transcriptTexts,
    template_section_count: templateSectionCount,
  });
  if (policyResult.status === "error") {
    throw new Error(policyResult.error);
  }

  const imageContext = noteImages.images;

  return {
    language,
    formatOverride,
    session: sessionContext.session,
    participants: sessionContext.participants,
    template,
    preMeetingMemo: sessionContext.preMeetingMemo,
    postMeetingMemo: sessionContext.postMeetingMemo,
    ...(sessionContext.sketchNote
      ? { sketchNote: sessionContext.sketchNote }
      : {}),
    transcripts,
    imageContext,
    noteImageIds: noteImages.noteImageIds,
    ...(noteImages.soleUnnumberedId
      ? { soleUnnumberedId: noteImages.soleUnnumberedId }
      : {}),
    sketches: noteImages.sketches,
    sessionId,
    lengthPolicy: policyResult.data,
    dictionaryTerms: parseDictionaryTermsJson(
      settingsValues.personalization_dictionary_terms,
    ),
    sourceNoteFingerprint: noteFingerprint(
      snapshot.rawContent,
      snapshot.rawContentFormat,
    ),
  };
}

async function loadTemplate(templateId: string | undefined) {
  if (!templateId) {
    return null;
  }

  try {
    return await getTemplateById(templateId);
  } catch (error) {
    console.error("[enhance] failed to load template", error);
    return null;
  }
}

/** Libellé du rendu pour un locuteur sans nom (`crates/transcript/src/label.rs`). */
const ANONYMOUS_SPEAKER = /^Speaker (\d+|[ABC])$/;

/**
 * Le modèle reçoit les locuteurs anonymes dans la langue de la synthèse
 * (issue 699) : la transcription affiche « Locuteur 4 » en français, la
 * synthèse ne doit pas citer « Speaker 4 ». Les noms et « You » ne changent
 * pas ; les données gardent « Speaker N ».
 */
function localizeAnonymousSpeakers(
  transcripts: Transcript[],
  language: string,
): void {
  if (!language.toLowerCase().startsWith("fr")) {
    return;
  }
  for (const transcript of transcripts) {
    for (const segment of transcript.segments) {
      const number = ANONYMOUS_SPEAKER.exec(segment.speaker ?? "")?.[1];
      if (number) {
        segment.speaker = `Locuteur ${number}`;
      }
    }
  }
}

function formatTranscripts(
  segments: SegmentPayload[],
  transcriptsMeta: TranscriptMeta[],
): Transcript[] {
  if (segments.length > 0 && transcriptsMeta.length > 0) {
    const startedAt = transcriptsMeta.reduce(
      (min, transcript) => Math.min(min, transcript.startedAt),
      Number.POSITIVE_INFINITY,
    );
    const endedAt = transcriptsMeta.reduce(
      (max, transcript) =>
        Math.max(max, transcript.endedAt ?? transcript.startedAt),
      Number.NEGATIVE_INFINITY,
    );

    return [
      {
        segments: segments.map((segment): Segment => ({
          speaker: segment.speaker_label,
          text: segment.text,
          startMs: segment.start_ms,
        })),
        startedAt: Number.isFinite(startedAt) ? startedAt : null,
        endedAt: Number.isFinite(endedAt) ? endedAt : null,
        nowMs: null,
      },
    ];
  }

  return [];
}

function getFormatOverride(
  settingsValues: SettingValues,
  templateId: string | undefined,
): string {
  if (templateId) {
    return "";
  }

  const value = settingsValues.auto_summary_prompt;
  return typeof value === "string" && value.trim() ? value : "";
}

/**
 * Images de la note envoyées au modèle, et texte de la note où chaque image
 * est remplacée par une référence lisible (issue 750). Les images sont lues
 * dans le contenu JSON de la note : son Markdown perd l'identifiant de la
 * pièce jointe et n'y laisse que `![]( "char-editor-width=80")`. Une image
 * jointe à la requête devient « [Image N] », N étant son rang parmi les
 * images jointes ; une image non jointe (modèle sans vision, fichier
 * introuvable, budget atteint) devient « [Image] ».
 *
 * Le mémo d'avant réunion (corps de la note au démarrage de la capture) suit
 * le même chemin (issue 829) : en JSON de l'éditeur, il part en Markdown avec
 * ses repères, sans identifiant de pièce jointe ni contenu `data:` ; déjà en
 * Markdown, il part tel quel.
 */
async function collectNoteImages(
  sessionId: string,
  snapshot: SessionContentSnapshot,
  modelReadsImages: boolean,
): Promise<{
  images: EnhanceImageContext[];
  noteMarkdown: string;
  /** La note, chaque croquis décrit : pour la mise au propre. */
  sketchNoteMarkdown: string;
  memoMarkdown: string;
  noteImageIds: string[];
  /** La seule image désignée par « [Image] » sans numéro, s'il n'y en a qu'une. */
  soleUnnumberedId?: string;
  sketches: NoteSketch[];
}> {
  const memo = snapshot.transcripts[0]?.memo ?? "";
  const memoReferences = collectImageReferences(memo);
  const memoDoc = parseMemoDoc(memo);
  const noteDoc = parseNoteDoc(snapshot);
  const noteReferences = noteDoc
    ? collectImageReferences(snapshot.rawContent)
    : collectImageReferences(snapshot.rawMarkdown);
  const attached = modelReadsImages
    ? await collectEnhanceImages(sessionId, [
        ...memoReferences,
        ...noteReferences,
      ])
    : [];
  // Rang par référence, alias compris : une image de la note déjà citée par
  // le mémo du transcript garde le rang de la pièce jointe (issue 804).
  const rankByReference = new Map(
    attached.flatMap(({ indexes }, rank) =>
      indexes.map((index) => [index, rank + 1] as const),
    ),
  );
  // Croquis du mode Dessin (issue 757) : la description de la scène suit le
  // repère, que l'image parte ou non au modèle.
  const sketches = await loadNoteSketches(
    [...memoReferences, ...noteReferences],
    (sceneId) =>
      loadDrawingScene({ read: readAttachmentBytes }, sessionId, sceneId),
    sceneDates(sessionId),
  );
  // Les références du mémo précèdent celles de la note : la position d'une
  // image de la note est décalée du nombre d'images du mémo.
  // Images désignées par « [Image] », sans numéro (QA 0.10.0-19, D4).
  const references = [...memoReferences, ...noteReferences];
  const unnumbered = new Set<string>();
  const label = (index: number, describedInMemo?: Set<string>) => {
    const rank = rankByReference.get(index);
    if (!rank) {
      const ref = references[index];
      unnumbered.add(ref?.attachmentId || ref?.filename || `#${index}`);
    }
    const sketch = sketches.get(index);
    return sketchMarker(
      rank ? `[Image ${rank}]` : "[Image]",
      sketch,
      !!sketch && !!describedInMemo?.has(sketch.sceneId),
    );
  };
  // Le mémo (« Pre-Meeting Notes ») copie la note au début de
  // l'enregistrement : un croquis qu'il décrit déjà n'est pas décrit une
  // seconde fois dans la note (QA 0.10.0-12).
  const describedInMemo = new Set<string>();
  const memoMarkdown = memoDoc
    ? docToMarkdown(memoDoc, (position) => {
        const sketch = sketches.get(position);
        if (sketch) describedInMemo.add(sketch.sceneId);
        return label(position);
      })
    : memo;
  const noteMarkdown = noteDoc
    ? docToMarkdown(noteDoc, (position) =>
        label(memoReferences.length + position, describedInMemo),
      )
    : snapshot.rawMarkdown;
  // La mise au propre n'a pas la section du mémo : le repère « même
  // croquis » n'y renverrait à rien (QA 0.10.0-16).
  const sketchNoteMarkdown =
    noteDoc && describedInMemo.size
      ? docToMarkdown(noteDoc, (position) =>
          label(memoReferences.length + position),
        )
      : noteMarkdown;
  const images = attached.map(({ image }) => image);
  // Images que la synthèse doit contenir, replacées ou ajoutées à sa fin
  // (issue 804) ; aucune lecture de fichier de plus.
  const noteImageIds = await noteImageAttachmentIds(
    sessionId,
    memoReferences,
    noteReferences,
    images.map((image) => image.attachmentId),
  );
  // Une seule image sans numéro dans la requête : sa pièce jointe, celle
  // des images de la synthèse qui n'est pas partie au modèle.
  const sentIds = new Set(images.map((image) => image.attachmentId));
  const unsent = noteImageIds.filter((id) => !sentIds.has(id));
  const soleUnnumberedId =
    unnumbered.size === 1 && unsent.length === 1 ? unsent[0] : undefined;
  return {
    images,
    noteMarkdown,
    ...(soleUnnumberedId ? { soleUnnumberedId } : {}),
    sketchNoteMarkdown,
    memoMarkdown,
    noteImageIds,
    // QA 0.10.0-17 : seuls les croquis que la synthèse contiendra sont mis
    // au propre. L'ancien croquis du mémo, après « Modifier le croquis »,
    // n'y est pas quand le modèle ne lit pas les images.
    sketches: sketchesToCleanUp(sketches).filter(
      (sketch) =>
        sketch.attachmentId && noteImageIds.includes(sketch.attachmentId),
    ),
  };
}

/** Date d'enregistrement de chaque scène, lue une fois à la demande. */
/**
 * Note de la séance pour une nouvelle passe « mise au propre » (« Régénérer »,
 * issue 987) : comme à l'import, chaque image devient « [Image] », suivi de
 * la description du croquis s'il en est un ; jamais le Markdown brut de
 * l'image. Aucune image ne part à cette passe.
 */
export async function noteMarkdownWithSketches(
  sessionId: string,
  snapshot: SessionContentSnapshot,
): Promise<string> {
  const noteDoc = parseNoteDoc(snapshot);
  if (!noteDoc) return snapshot.rawMarkdown;
  const sketches = await loadNoteSketches(
    collectImageReferences(snapshot.rawContent),
    (sceneId) =>
      loadDrawingScene({ read: readAttachmentBytes }, sessionId, sceneId),
  );
  return docToMarkdown(noteDoc, (position) =>
    sketchMarker("[Image]", sketches.get(position)),
  );
}

function sceneDates(sessionId: string) {
  let dates: Promise<Map<string, number>> | undefined;
  return async (sceneId: string) => {
    dates ??= listAttachmentDates(sessionId);
    return (await dates).get(sceneId);
  };
}

const IMAGE_MARKER = "SYNTHEOIMAGEREF";
const IMAGE_MARKER_RE = new RegExp(`${IMAGE_MARKER}(\\d+)${IMAGE_MARKER}`, "g");

/**
 * Markdown d'un document de l'éditeur où chaque image devient
 * `label(position)`. Le sérialiseur Markdown échappe les crochets : un repère
 * alphanumérique passe tel quel, puis devient la référence lisible.
 */
function docToMarkdown(
  doc: unknown,
  label: (position: number) => string,
): string {
  return json2md(
    replaceNoteImages(
      doc,
      (position) => `${IMAGE_MARKER}${position}${IMAGE_MARKER}`,
    ) as Parameters<typeof json2md>[0],
  ).replace(IMAGE_MARKER_RE, (_, position: string) => label(Number(position)));
}

/** Mémo du transcript en JSON de l'éditeur (même test que la collecte). */
function parseMemoDoc(memo: string): unknown {
  const trimmed = memo.trim();
  if (!trimmed.startsWith("{")) {
    return null;
  }
  try {
    const doc = JSON.parse(trimmed) as unknown;
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

function parseNoteDoc(snapshot: SessionContentSnapshot): unknown {
  if (snapshot.rawContentFormat === "markdown" || !snapshot.rawContent) {
    return null;
  }
  try {
    const doc = JSON.parse(snapshot.rawContent) as unknown;
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

function getSessionContext(
  snapshot: SessionContentSnapshot,
  meetingChatContext: string,
  noteMarkdown: string,
  memoMarkdown: string,
  sketchNoteMarkdown: string,
) {
  const transcriptsMeta = snapshot.transcripts.map((transcript) => ({
    id: transcript.id,
    startedAt: transcript.started_at,
    endedAt: transcript.ended_at,
  }));

  const meetingSourceContext = formatSessionSourceAppsContext(
    snapshot.sourceApps,
  );
  const supplementalContext = [meetingSourceContext, meetingChatContext]
    .filter((value) => value.trim())
    .join("\n\n");

  const memos = meetingMemos({
    noteMarkdown,
    memoMarkdown,
    supplementalContext,
    comparableNote: sketchNoteMarkdown,
  });
  const sketchNote = supplementalContext
    ? [sketchNoteMarkdown, supplementalContext]
        .filter((value) => value.trim())
        .join("\n\n")
    : sketchNoteMarkdown;
  return {
    ...memos,
    // La mise au propre lit la note entière, croquis décrits, même quand la
    // synthèse ne l'envoie qu'une fois (issue 972).
    sketchNote: sketchNote === memos.postMeetingMemo ? undefined : sketchNote,
    session: getSessionData(snapshot),
    participants: getParticipants(snapshot),
    transcriptsMeta,
  };
}

function getSessionData(snapshot: SessionContentSnapshot): Session {
  return {
    title: snapshot.title || null,
    startedAt: null,
    endedAt: null,
    event: null,
  };
}

function getParticipants(snapshot: SessionContentSnapshot): Participant[] {
  return snapshot.participants
    .filter((participant) => participant.name)
    .map((participant) => ({
      name: participant.name,
      jobTitle: participant.jobTitle || null,
    }));
}

async function getTranscriptSegments(
  snapshot: SessionContentSnapshot,
): Promise<SegmentPayload[]> {
  const result = await transcriptionCommands.renderSessionTranscript({
    session_id: snapshot.sessionId,
    self_human_id: snapshot.ownerUserId || null,
  });
  if (result.status === "error") {
    throw new Error(result.error);
  }
  if (!result.data) {
    return [];
  }

  return result.data.segments.reduce<SegmentPayload[]>((result, segment) => {
    if (segment.words.length > 0) {
      result.push(toSegmentPayload(segment));
    }
    return result;
  }, []);
}

function toSegmentPayload(segment: RenderedTranscriptSegment): SegmentPayload {
  return {
    speaker_label: segment.speaker_label,
    start_ms: segment.start_ms,
    end_ms: segment.end_ms,
    text: segment.text,
    words: segment.words.map((word) => ({
      text: word.text,
      start_ms: word.start_ms,
      end_ms: word.end_ms,
    })),
  };
}
