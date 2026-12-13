// « Revenir au croquis précédent » (décision de William, QA de l'alpha
// 0.10.0-3, option B) : une modification du croquis depuis la synthèse ne
// passe pas par Ctrl Z ; l'état d'avant (image de la synthèse et croquis de
// Mes notes) est gardé, rangé sous le nouveau croquis, jusqu'à la
// modification suivante ou au retour. Gardé le temps de la séance.
import type { DrawingImageAttrs } from "../frame/frame-state";

export type PreviousSketch = {
  /** Attributs de l'image de la synthèse avant la modification. */
  summary: Record<string, unknown>;
  /** Croquis de Mes notes avant la modification, s'il y était. */
  notes: DrawingImageAttrs | null;
};

const previous = new Map<string, PreviousSketch>();
const keyOf = (sessionId: string, sketchAttachmentId: string) =>
  `${sessionId}\u0000${sketchAttachmentId}`;

export function rememberPreviousSketch(
  sessionId: string,
  sketchAttachmentId: string,
  value: PreviousSketch,
) {
  previous.set(keyOf(sessionId, sketchAttachmentId), value);
}

export function previousSketchFor(
  sessionId: string,
  sketchAttachmentId: string | null,
): PreviousSketch | undefined {
  if (!sketchAttachmentId) return undefined;
  return previous.get(keyOf(sessionId, sketchAttachmentId));
}

export function forgetPreviousSketch(
  sessionId: string,
  sketchAttachmentId: string,
) {
  previous.delete(keyOf(sessionId, sketchAttachmentId));
}

/** Attributs d'image d'un croquis ou d'un schéma, ceux que la modification change. */
export const FIGURE_ATTRS = [
  "attachmentId",
  "src",
  "alt",
  "diagramSceneId",
  "sketchAttachmentId",
  "drawingSceneId",
] as const;

export function pickFigureAttrs(
  attrs: Record<string, unknown>,
): Record<string, unknown> {
  return Object.fromEntries(
    FIGURE_ATTRS.filter((key) => attrs[key] !== undefined).map((key) => [
      key,
      attrs[key],
    ]),
  );
}
