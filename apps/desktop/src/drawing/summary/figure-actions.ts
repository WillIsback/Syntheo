// Actions du pied de figure (spec § 2.3) : « Régénérer » relit la scène
// actuelle du croquis et refait une passe ; « Style » et « Type » refont la
// mise en page et le PNG à partir de la couche 1 enregistrée, sans rappeler
// le modèle. Chacune renvoie les attributs de la nouvelle image du schéma,
// posés par le pied de figure en une transaction annulable.
import type { LanguageModel } from "ai";

import type { DiagramType } from "../describe/diagram-schema";
import { cleanUpSketch } from "../describe/pass";
import type { DiagramLabels } from "../diagram/paint";
import type { DiagramStyle } from "../diagram/scene";
import { listAttachmentDates } from "../frame/attachment-io";
import { type DrawingStoreDeps, loadDrawingScene } from "../frame/store";
import { illustrateSummary } from "../illustrate/pass";
import { loadDiagramFile } from "./diagram-file";
import type { DiagramImageAttrs } from "./place-diagram";
import {
  type DiagramPreferences,
  diagramLook,
  produceDiagram,
  providerIdOf,
  transcriptAround,
} from "./sketch-cleanups";

export type FigureContext = {
  deps: DrawingStoreDeps;
  sessionId: string;
  preferences: () => Promise<DiagramPreferences>;
  labels: (type: DiagramType) => DiagramLabels;
  /** Note et transcription de la séance, pour une nouvelle passe. */
  meeting: () => Promise<MeetingContext>;
  /** Synthèse en Markdown, pour refaire un schéma qui en est tiré. */
  summary: () => Promise<string>;
};

export type MeetingContext = {
  note: string;
  transcripts: Parameters<typeof transcriptAround>[0];
  /** Langue de la synthèse (spec § 12.3). */
  language?: string;
};

export type SketchRef = { attachmentId: string; sceneId: string };

/** Nouvelle passe sur la scène actuelle du croquis ; `null` : échec. */
export async function regenerateDiagram(
  context: FigureContext,
  input: {
    model: LanguageModel;
    sketch: SketchRef;
    forced?: DiagramStyle | null;
    /** Consigne de l'utilisateur pour cette régénération (spec § 12.8). */
    instruction?: string;
    signal?: AbortSignal;
  },
): Promise<DiagramImageAttrs | null> {
  const scene = await loadDrawingScene(
    context.deps,
    context.sessionId,
    input.sketch.sceneId,
  );
  if (!scene) return null;
  const [meeting, dates] = await Promise.all([
    context.meeting(),
    listAttachmentDates(context.sessionId),
  ]);
  const transcript = transcriptAround(
    meeting.transcripts,
    dates.get(input.sketch.sceneId),
  );
  const model = await cleanUpSketch({
    model: input.model,
    providerId: providerIdOf(input.model),
    scene,
    note: meeting.note,
    transcript: transcript.text,
    transcriptAnchor: transcript.anchor,
    language: meeting.language,
    instruction: input.instruction,
    signal: input.signal,
  });
  if (!model) return null;
  return produceDiagram({
    deps: context.deps,
    sessionId: context.sessionId,
    model,
    look: diagramLook(input.forced ?? null, await context.preferences()),
    labels: context.labels,
    sketch: input.sketch,
  });
}

/**
 * Même schéma, autre style ou autre type : nouvelle mise en page et nouveau
 * PNG ; `null` si le fichier du schéma est illisible.
 */
export async function relayoutDiagram(
  context: FigureContext,
  input: {
    diagramSceneId: string;
    sketch: { attachmentId: string | null; sceneId: string | null };
    style?: DiagramStyle;
    type?: DiagramType;
  },
): Promise<DiagramImageAttrs | null> {
  const file = await loadDiagramFile(
    context.deps,
    context.sessionId,
    input.diagramSceneId,
  );
  if (!file) return null;
  const forced = input.style ?? file.scene.style;
  return produceDiagram({
    deps: context.deps,
    sessionId: context.sessionId,
    model: file.model,
    look: diagramLook(forced, await context.preferences()),
    type: input.type ?? file.scene.type,
    labels: context.labels,
    sketch: input.sketch,
  });
}

/**
 * « Régénérer » un schéma tiré de la synthèse (lot 11, spec § 11.3) : une
 * nouvelle passe sur la synthèse actuelle ; `null` : échec.
 */
export async function regenerateIllustration(
  context: FigureContext,
  input: {
    model: LanguageModel;
    forced?: DiagramStyle | null;
    type?: DiagramType;
    instruction?: string;
    signal?: AbortSignal;
  },
): Promise<DiagramImageAttrs | null> {
  const [summary, meeting] = await Promise.all([
    context.summary(),
    context.meeting(),
  ]);
  const model = await illustrateSummary({
    model: input.model,
    providerId: providerIdOf(input.model),
    summary,
    language: meeting.language,
    instruction: input.instruction,
    type: input.type,
    signal: input.signal,
  });
  if (!model) return null;
  return produceDiagram({
    deps: context.deps,
    sessionId: context.sessionId,
    model,
    look: diagramLook(input.forced ?? null, await context.preferences()),
    labels: context.labels,
  });
}
