// PNG enregistré d'un croquis (spec § 3.1) : fond blanc, largeur
// `min(1280, 2 × largeur affichée)`, quel que soit le thème de l'écran.
import { SKETCH_PAPER } from "../sketch/ink";
import { drawSketch } from "../sketch/render";
import type { SketchScene } from "../sketch/scene";

export const MAX_PNG_WIDTH = 1280;

export function pngScale(displayWidth: number) {
  return Math.min(MAX_PNG_WIDTH, 2 * displayWidth) / displayWidth;
}

export async function exportSketchPng(scene: SketchScene): Promise<Uint8Array> {
  const scale = pngScale(scene.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(scene.width * scale);
  canvas.height = Math.round(scene.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas_2d_unavailable");
  ctx.scale(scale, scale);
  drawSketch(ctx, scene.elements, {
    mode: "light",
    // QA 0.10.0-6 : toute la hauteur entière du canvas (565 lignes pour
    // 564,7), sinon la dernière ligne reste à demi transparente.
    paper: {
      color: SKETCH_PAPER,
      width: canvas.width / scale,
      height: canvas.height / scale,
    },
  });
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("png_export_failed");
  return new Uint8Array(await blob.arrayBuffer());
}
