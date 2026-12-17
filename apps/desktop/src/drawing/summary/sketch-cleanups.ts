import type { LanguageModel } from "ai";

import type { Transcript } from "@syntheo/plugin-template";

import type { Diagram, DiagramType } from "../describe/diagram-schema";
import { cleanUpSketch, draftDiagram } from "../describe/pass";
import {
  applyEditsToModel,
  hasEdits,
  type SceneEdits,
} from "../diagram/edit-scene";
import type { DiagramLabels } from "../diagram/paint";
import {
  effectiveStyle,
  normalizeDiagramStyle,
  normalizeTableauFont,
} from "../diagram/preferences";
import type { DiagramScene, DiagramStyle } from "../diagram/scene";
import type { DrawingStoreDeps } from "../frame/store";
// Passes « mise au propre » des croquis d'une synthèse (spec § 2.3 et § 4.2)
// : une par croquis, lancées en même temps que la synthèse ; quand la
// synthèse est enregistrée, chaque schéma valide est mis en page, rendu en
// PNG, enregistré, puis remplace son croquis. Un échec laisse le croquis,
// avec une info discrète dans le pied de la figure.
import { DESIGN_WIDTH } from "../layout/common";
import { setCleanupState } from "./cleanup-status";
import {
  buildDiagramScene,
  type DiagramLook,
  renderDiagramPng,
  saveDiagram,
} from "./diagram-file";
import { diagramAlt } from "./labels";
import type { NoteSketch } from "./note-sketches";
import { type DiagramImageAttrs, placeDiagram } from "./place-diagram";

import type { EnhanceImageContext } from "~/ai/image-budget";
import { readDocumentPalette } from "~/shared/theme/palette";

type CleanupJob = {
  sketch: NoteSketch;
  result: Promise<Diagram | null>;
  /** Schéma du squelette seul, posé en attendant le modèle. */
  draft: Diagram | null;
};

/** Passes en cours, rangées par arguments de la synthèse (même objet). */
const jobsByArgs = new WeakMap<object, CleanupJob[]>();

type SummaryArgs = {
  sketches?: NoteSketch[];
  imageContext: EnhanceImageContext[];
  postMeetingMemo: string;
  /** Note où chaque croquis est décrit (QA 0.10.0-16) ; sinon la note. */
  sketchNote?: string;
  transcripts: Transcript[];
  /** Langue de la synthèse (spec § 12.3). */
  language?: string | null;
};

/** Identifiant du fournisseur, pour l'effort de raisonnement de la passe. */
export function providerIdOf(model: LanguageModel): string {
  if (typeof model === "string") return model.split(":")[0] ?? "";
  return String(model.provider ?? "").split(".")[0] ?? "";
}

/**
 * Texte de la transcription et position du moment du dessin : la longueur du
 * texte déjà dit quand la scène a été enregistrée ; sans date, la fin.
 */
export function transcriptAround(
  transcripts: readonly Transcript[],
  drawnAt?: number,
): { text: string; anchor?: number } {
  let text = "";
  let anchor: number | undefined;
  for (const transcript of transcripts) {
    for (const segment of transcript.segments) {
      const at =
        transcript.startedAt !== null && segment.startMs !== null
          ? transcript.startedAt + segment.startMs
          : null;
      if (
        anchor === undefined &&
        drawnAt !== undefined &&
        at !== null &&
        at > drawnAt
      ) {
        anchor = text.length;
      }
      const line = segment.speaker
        ? `${segment.speaker}: ${segment.text}`
        : segment.text;
      text = text ? `${text}\n${line}` : line;
    }
  }
  return { text, anchor };
}

async function runCleanup(input: {
  sessionId: string;
  model: LanguageModel;
  sketch: NoteSketch;
  note: string;
  transcripts: readonly Transcript[];
  language?: string;
  signal?: AbortSignal;
}): Promise<Diagram | null> {
  const { sketch } = input;
  const transcript = transcriptAround(input.transcripts, sketch.drawnAt);
  try {
    return await cleanUpSketch({
      model: input.model,
      providerId: providerIdOf(input.model),
      scene: sketch.scene,
      note: input.note,
      transcript: transcript.text,
      transcriptAnchor: transcript.anchor,
      language: input.language,
      signal: input.signal,
    });
  } catch (error) {
    console.warn("[drawing] sketch clean-up abandoned", error);
    return null;
  }
}

function draftOf(sketch: NoteSketch): Diagram | null {
  try {
    return draftDiagram(sketch.scene);
  } catch (error) {
    console.warn("[drawing] provisional diagram skipped", error);
    return null;
  }
}

/** Lance une passe par croquis de la note, en même temps que la synthèse. */
export function startSketchCleanups(input: {
  sessionId: string;
  model: LanguageModel;
  args: SummaryArgs;
  signal?: AbortSignal;
}) {
  const sketches = (input.args.sketches ?? []).filter((s) => s.attachmentId);
  if (!sketches.length) return;
  jobsByArgs.set(
    input.args,
    sketches.map((sketch) => {
      setCleanupState(input.sessionId, sketch.attachmentId!, "pending");
      return {
        sketch,
        draft: draftOf(sketch),
        result: runCleanup({
          sessionId: input.sessionId,
          model: input.model,
          sketch,
          note: input.args.sketchNote ?? input.args.postMeetingMemo,
          transcripts: input.args.transcripts,
          language: input.args.language ?? undefined,
          // Banc 12c : pas d'image pour cette passe (le modèle tournait à
          // vide, 4 000 jetons et délai atteint) ; le squelette suffit.
          signal: input.signal,
        }),
      };
    }),
  );
}

/** Passes lancées pour ces arguments ; chacune n'est remise qu'une fois. */
export function takeSketchCleanups(args: object): CleanupJob[] {
  const jobs = jobsByArgs.get(args) ?? [];
  jobsByArgs.delete(args);
  return jobs;
}

/** Remet des passes en attente, pour une nouvelle tentative de l'étape. */
export function restoreSketchCleanups(args: object, jobs: CleanupJob[]) {
  if (jobs.length) jobsByArgs.set(args, jobs);
}

/** Synthèse non enregistrée : les croquis en attente reviennent au repos. */
export function releaseSketchCleanups(sessionId: string, jobs: CleanupJob[]) {
  for (const job of jobs) {
    if (job.sketch.attachmentId) {
      setCleanupState(sessionId, job.sketch.attachmentId, null);
    }
  }
}

export type DiagramPreferences = { style: unknown; tableauFont: unknown };

export function diagramLook(
  forced: DiagramStyle | null,
  preferences: DiagramPreferences,
  width?: number,
): DiagramLook {
  return {
    forced,
    style: effectiveStyle(forced, normalizeDiagramStyle(preferences.style)),
    labelFont: normalizeTableauFont(preferences.tableauFont),
    // Issue 989 : un croquis agrandi donne un schéma aussi large.
    ...(width && width > DESIGN_WIDTH ? { width } : {}),
  };
}

/** Met en page, rend et enregistre un schéma : attributs de son image. */
export async function produceDiagram(input: {
  deps: DrawingStoreDeps;
  sessionId: string;
  model: Diagram;
  look: DiagramLook;
  type?: DiagramType;
  labels: (type: DiagramType) => DiagramLabels;
  /** Absent : schéma tiré de la synthèse (« Illustrer »). */
  sketch?: { attachmentId: string | null; sceneId: string | null };
  /** Schéma provisoire, tiré du seul croquis (issue 984). */
  provisional?: boolean;
  /**
   * Retouches à la main (issue 983) : renommages et suppressions appliqués
   * au modèle, retenus dans le fichier.
   */
  edits?: SceneEdits;
  /** Scène déjà faite (retouchée à la main) : pas de nouvelle mise en page. */
  scene?: DiagramScene;
}): Promise<DiagramImageAttrs> {
  const edits = input.edits && hasEdits(input.edits) ? input.edits : undefined;
  const model = edits ? applyEditsToModel(input.model, edits) : input.model;
  const scene =
    input.scene ?? (await buildDiagramScene(model, input.look, input.type));
  const png = await renderDiagramPng(
    scene,
    input.look,
    readDocumentPalette(),
    input.labels(scene.type),
  );
  const saved = await saveDiagram(input.deps, input.sessionId, {
    file: {
      version: 1,
      model,
      scene,
      look: {
        style: input.look.style,
        labelFont: input.look.labelFont,
        ...(input.look.width ? { width: input.look.width } : {}),
      },
      ...(edits ? { edits } : {}),
    },
    png,
  });
  return {
    attachmentId: saved.attachmentId,
    src: saved.src,
    alt: diagramAlt(model, { provisional: input.provisional }),
    diagramSceneId: saved.diagramSceneId,
    sketchAttachmentId: input.sketch?.attachmentId ?? null,
    drawingSceneId: input.sketch?.sceneId ?? null,
  };
}

/**
 * Après l'enregistrement de la synthèse : attend chaque passe, puis pose le
 * schéma à la place de son croquis. Jamais d'exception : un échec reste
 * signalé dans le pied de la figure.
 */
export async function finishSketchCleanups(input: {
  deps: DrawingStoreDeps;
  sessionId: string;
  enhancedNoteId: string;
  jobs: CleanupJob[];
  preferences: () => Promise<DiagramPreferences>;
  labels: (type: DiagramType) => DiagramLabels;
}) {
  await Promise.all(
    input.jobs.map(async ({ sketch, result, draft }) => {
      const sketchAttachmentId = sketch.attachmentId!;
      const place = async (
        model: Diagram,
        replaces?: string,
        isDraft = false,
      ) => {
        const attrs = await produceDiagram({
          provisional: isDraft,
          deps: input.deps,
          sessionId: input.sessionId,
          model,
          look: diagramLook(
            null,
            await input.preferences(),
            sketch.scene.width,
          ),
          labels: input.labels,
          sketch: { attachmentId: sketchAttachmentId, sceneId: sketch.sceneId },
        });
        const placed = await placeDiagram({
          sessionId: input.sessionId,
          enhancedNoteId: input.enhancedNoteId,
          sketchAttachmentId,
          attrs,
          ...(replaces ? { replaces } : {}),
        });
        return placed ? attrs : null;
      };
      // Chargement optimiste : le schéma du code d'abord, sans attendre le
      // modèle ; un échec ici n'empêche pas la suite.
      let provisional: DiagramImageAttrs | null = null;
      if (draft) {
        provisional = await place(draft, undefined, true).catch(
          (error: unknown) => {
            console.warn("[drawing] provisional diagram not placed", error);
            return null;
          },
        );
      }
      try {
        const model = await result;
        if (!model) {
          // Le schéma du code reste : il ne manque rien de dessiné, mais le
          // pied dit que le modèle ne l'a pas complété (QA 0.10.0-6, G1010).
          setCleanupState(
            input.sessionId,
            sketchAttachmentId,
            provisional ? "incomplete" : "failed",
          );
          return;
        }
        await place(model, provisional?.diagramSceneId);
        setCleanupState(input.sessionId, sketchAttachmentId, null);
      } catch (error) {
        console.warn("[drawing] diagram not placed", error);
        setCleanupState(
          input.sessionId,
          sketchAttachmentId,
          provisional ? null : "failed",
        );
      }
    }),
  );
}
