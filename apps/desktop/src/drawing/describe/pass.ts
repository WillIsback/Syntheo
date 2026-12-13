// Passe « mise au propre » d'un croquis (spec § 4.2 et § 12, issue 971) : le
// code construit le squelette du schéma, le modèle le complète (une requête
// par croquis, en parallèle de la synthèse, raisonnement bas, 180 s au plus,
// une nouvelle demande si la réponse n'est pas lisible et s'il reste le
// temps). `null` : rien de dessiné (§ 2.3), ou pas de réponse utilisable ;
// l'appelant garde alors le schéma provisoire (`draftDiagram`).
import type { LanguageModel } from "ai";

import type { SketchScene } from "../sketch/scene";
import {
  type Completion,
  completeSkeleton,
  completionSchema,
  EMPTY_COMPLETION,
} from "./completion";
import type { Diagram } from "./diagram-schema";
import {
  buildSketchCleanupPrompt,
  SKETCH_CLEANUP_INSTRUCTIONS,
} from "./prompt";
import { buildSkeleton, skeletonForModel } from "./skeleton";

import { reasoningProviderOptions } from "~/ai/reasoning-effort";
import {
  generateStructured,
  StructuredOutputError,
} from "~/ai/structured-output";

/**
 * QA 0.10.0-6 (G1010) : sur un croquis dense, un 1er essai peut raisonner
 * jusqu'au plafond de 4 000 jetons (~94 s, synthèse en parallèle) sans rien
 * rendre ; sa relance a pris 25 s. 180 s laissent ~85 s à la relance.
 */
export const SKETCH_CLEANUP_TIMEOUT_MS = 180_000;
/** Temps restant sous lequel un nouvel essai ne part plus. */
const MIN_ATTEMPT_MS = 60_000;
const MAX_OUTPUT_TOKENS = 4000;
/**
 * Spec § 12.4, réglée au banc 12c (Qwen4, 12 cas × 2) : à 0,5, 24/24 types
 * justes et la médiane la plus courte (11,5 s) ; 0 et 0,2 : 20/24 ; 0,8 :
 * 21 s de médiane.
 */
export const SKETCH_CLEANUP_TEMPERATURE = 0.5;
const ATTEMPTS = 2;

export async function cleanUpSketch(input: {
  model: LanguageModel;
  providerId: string;
  scene: SketchScene;
  note: string;
  transcript: string;
  transcriptAnchor?: number;
  /** Langue de la réunion (code), celle de la synthèse (spec § 12.3). */
  language?: string;
  /** Consigne de l'utilisateur pour cette régénération (spec § 12.8). */
  instruction?: string;
  /** Fenêtre de contexte du modèle, en jetons, si elle est connue. */
  contextTokens?: number;
  /** Température ; par défaut SKETCH_CLEANUP_TEMPERATURE (banc). */
  temperature?: number;
  /** PNG du croquis, quand le modèle lit les images (spec § 12.3). */
  image?: { base64: string; mimeType: string };
  signal?: AbortSignal;
  now?: () => number;
}): Promise<Diagram | null> {
  input.signal?.throwIfAborted();
  const skeleton = buildSkeleton(input.scene);
  if (!skeleton) return null;

  const now = input.now ?? Date.now;
  const deadline = now() + SKETCH_CLEANUP_TIMEOUT_MS;
  const prompt = buildSketchCleanupPrompt({
    skeleton: skeletonForModel(skeleton),
    note: input.note,
    transcript: input.transcript,
    transcriptAnchor: input.transcriptAnchor,
    language: input.language,
    instruction: input.instruction,
    contextTokens: input.contextTokens,
  });
  const instructed = Boolean(input.instruction?.trim());
  const providerOptions =
    reasoningProviderOptions(input.providerId, "", "low") ?? undefined;

  // Délai de toute la passe, nouvelles tentatives comprises.
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("timeout", "TimeoutError")),
    SKETCH_CLEANUP_TIMEOUT_MS,
  );
  const forward = () => controller.abort(input.signal?.reason);
  input.signal?.addEventListener("abort", forward, { once: true });
  try {
    const answer = await attempts(input.signal, controller.signal);
    // Sans réponse du modèle : null ; l'appelant garde le schéma provisoire
    // (draftDiagram) et le dit, au lieu de le reposer comme un succès.
    return answer ? completeSkeleton(skeleton, answer, { instructed }) : null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", forward);
  }

  async function attempts(
    outer: AbortSignal | undefined,
    signal: AbortSignal,
  ): Promise<Completion | null> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const remaining = deadline - now();
      if (remaining <= 0 || (attempt > 0 && remaining < MIN_ATTEMPT_MS)) {
        return null;
      }
      try {
        return await generateStructured({
          model: input.model,
          instructions: SKETCH_CLEANUP_INSTRUCTIONS,
          prompt,
          schema: completionSchema,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          timeoutMs: remaining,
          // Issue 984 : la relance en texte suit la même règle des 60 s.
          fallbackMinMs: MIN_ATTEMPT_MS,
          now,
          abortSignal: signal,
          providerOptions,
          temperature: input.temperature ?? SKETCH_CLEANUP_TEMPERATURE,
          ...(input.image ? { images: [input.image] } : {}),
        });
      } catch (error) {
        if (outer?.aborted) throw error;
        console.warn("[drawing] sketch clean-up failed", error);
        if (!(error instanceof StructuredOutputError)) return null;
      }
    }
    return null;
  }
}

/**
 * Schéma tiré du seul squelette (code, instantané) : posé tout de suite à la
 * place du croquis, en attendant la réponse du modèle (retour de William,
 * alpha 0.10.0-4, chargement optimiste). Rien de dessiné n'y manque.
 */
export function draftDiagram(scene: SketchScene): Diagram | null {
  const skeleton = buildSkeleton(scene);
  return skeleton ? completeSkeleton(skeleton, EMPTY_COMPLETION) : null;
}
