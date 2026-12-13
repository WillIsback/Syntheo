// Croquis de la note dans la synthèse (spec § 4.1) : chaque image de la note
// qui porte la scène d'un dessin reçoit, après son repère « [Image N] », la
// description en texte du croquis. Un modèle sans vision garde ainsi ses
// mots et sa structure ; la passe « mise au propre » repart de la même scène.
import {
  describeSketchForModel,
  formatSketchDescription,
} from "../describe/sketch-text";
import type { SketchScene } from "../sketch/scene";

export type NoteSketch = {
  /** Scène du croquis (pièce jointe JSON). */
  sceneId: string;
  /** PNG du croquis ; `null` : image sans pièce jointe connue. */
  attachmentId: string | null;
  scene: SketchScene;
  lines: string[];
  /** Nombre de traits libres : le PNG ne part que s'il y en a (§ 4.2). */
  strokes: number;
  /** Enregistrement de la scène (ms) : le moment du dessin dans la réunion. */
  drawnAt?: number;
};

type SketchReference = { attachmentId?: string; drawingSceneId?: string };

/**
 * Croquis désignés par les références d'images, rangés par indice de
 * référence. Une scène citée deux fois (mémo et note) n'est lue qu'une
 * fois ; une scène absente ou illisible est ignorée : l'image reste une
 * image ordinaire.
 */
export async function loadNoteSketches(
  references: readonly SketchReference[],
  read: (sceneId: string) => Promise<SketchScene | null>,
  drawnAt?: (sceneId: string) => Promise<number | undefined>,
): Promise<Map<number, NoteSketch>> {
  const scenes = new Map<string, Promise<SketchScene | null>>();
  const sketches = new Map<number, NoteSketch>();
  for (const [index, ref] of references.entries()) {
    const sceneId = ref.drawingSceneId;
    if (!sceneId) continue;
    let pending = scenes.get(sceneId);
    if (!pending) {
      pending = read(sceneId).catch(() => null);
      scenes.set(sceneId, pending);
    }
    const scene = await pending;
    if (!scene) continue;
    const { lines, strokes } = describeSketchForModel(scene);
    const at = await drawnAt?.(sceneId).catch(() => undefined);
    sketches.set(index, {
      sceneId,
      attachmentId: ref.attachmentId ?? null,
      scene,
      lines,
      strokes,
      ...(at !== undefined ? { drawnAt: at } : {}),
    });
  }
  return sketches;
}

/**
 * Repère d'une image, suivi de la description si c'est un croquis. Un
 * croquis déjà décrit dans le mémo (`alreadyDescribed`) n'est pas décrit
 * une seconde fois : son repère y renvoie (QA 0.10.0-12).
 */
export function sketchMarker(
  marker: string,
  sketch: NoteSketch | undefined,
  alreadyDescribed = false,
) {
  if (!sketch) return marker;
  if (alreadyDescribed) {
    return `${marker} (même croquis que dans les notes d'avant la réunion)`;
  }
  return formatSketchDescription(marker, sketch.lines);
}

/** Croquis à mettre au propre : un par pièce jointe, dans l'ordre. */
export function sketchesToCleanUp(
  sketches: Map<number, NoteSketch>,
): NoteSketch[] {
  const seen = new Set<string>();
  return [...sketches.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([, sketch]) => {
      if (!sketch.attachmentId || seen.has(sketch.attachmentId)) return [];
      seen.add(sketch.attachmentId);
      return [sketch];
    });
}

/** Consigne ajoutée seulement si la note contient un croquis (§ 4.1). */
export const SKETCH_CONTEXT_NOTE =
  "Some images are user sketches, described in text after their marker. Show each sketch with its [Image N] marker where it belongs. Do not describe its layout: Syntheo redraws it as a clean diagram.";
