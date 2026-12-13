// Passe « mise au propre » d'un croquis (spec § 4.2) : une requête par
// croquis, en parallèle de la synthèse, en raisonnement bas, 120 s au plus.
// La réponse est réparée puis validée ; une nouvelle demande au plus si rien
// d'utilisable ne reste. `null` : le croquis reste tel quel (§ 2.3).
import type { LanguageModel } from "ai";

import type { SketchScene } from "../sketch/scene";
import { type Diagram, diagramDraftSchema } from "./diagram-schema";
import {
  buildSketchCleanupPrompt,
  SKETCH_CLEANUP_INSTRUCTIONS,
} from "./prompt";
import { repairDiagram } from "./repair";
import { fitDiagramToSketch } from "./sketch-fit";
import { describeSketchForModel } from "./sketch-text";

import { reasoningProviderOptions } from "~/ai/reasoning-effort";
import { generateStructured } from "~/ai/structured-output";

export const SKETCH_CLEANUP_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_TOKENS = 4000;
const ATTEMPTS = 2;

export async function cleanUpSketch(input: {
  model: LanguageModel;
  providerId: string;
  scene: SketchScene;
  note: string;
  transcript: string;
  transcriptAnchor?: number;
  /** PNG du croquis, seulement s'il a des traits libres (spec § 4.2). */
  image?: { base64: string; mimeType: string };
  signal?: AbortSignal;
  now?: () => number;
}): Promise<Diagram | null> {
  input.signal?.throwIfAborted();
  const { lines } = describeSketchForModel(input.scene);
  if (!lines.length) return null;

  const now = input.now ?? Date.now;
  const deadline = now() + SKETCH_CLEANUP_TIMEOUT_MS;
  const prompt = buildSketchCleanupPrompt({
    sketchLines: lines,
    note: input.note,
    transcript: input.transcript,
    transcriptAnchor: input.transcriptAnchor,
  });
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
    return await attempts(input.signal, controller.signal);
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", forward);
  }

  async function attempts(
    outer: AbortSignal | undefined,
    signal: AbortSignal,
  ): Promise<Diagram | null> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const remaining = deadline - now();
      if (remaining <= 0) return null;
      try {
        const draft = await generateStructured({
          model: input.model,
          instructions: SKETCH_CLEANUP_INSTRUCTIONS,
          prompt,
          schema: diagramDraftSchema,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          timeoutMs: remaining,
          abortSignal: signal,
          providerOptions,
          ...(input.image ? { images: [input.image] } : {}),
        });
        const diagram = repairDiagram(draft);
        if (diagram) return fitDiagramToSketch(diagram, input.scene);
      } catch (error) {
        if (outer?.aborted) throw error;
        console.warn("[drawing] sketch clean-up failed", error);
        return null;
      }
    }
    return null;
  }
}
