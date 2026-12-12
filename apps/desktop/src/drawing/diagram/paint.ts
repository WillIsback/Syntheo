// Outils de dessin communs aux deux styles d'un schéma mis au propre :
// polices, crayon de provenance, blocs de texte, flèches, en-tête et
// légende. Canvas 2D seulement, sans DOM : le même code sert à l'écran et
// au PNG.

import type { DiagramColors } from "./colors";
import type { DiagramNode } from "./scene";
import { wrapLabel } from "./text";

export const FONT_GEIST = '"Geist Variable", "Geist", system-ui, sans-serif';
export const FONT_NEWSREADER =
  '"Newsreader Variable", "Newsreader", Georgia, serif';
export const FONT_KALAM = 'Kalam, "Geist Variable", cursive';

export type LabelFont = "geist" | "kalam";

/** Textes d'interface dessinés dans le schéma, traduits par l'appelant. */
export type DiagramLabels = {
  /** Capitales au-dessus du titre (« SCHÉMA », « PROCESSUS »…). */
  kicker: string;
  legendSketch: string;
  legendAdded: string;
};

export type TextStyle = {
  labelFont: string;
  labelSize: number;
  labelWeight: number;
  labelLine: number;
  subFont: string;
  subSize: number;
  subLine: number;
};

export function textStyle(font: LabelFont): TextStyle {
  return font === "kalam"
    ? {
        labelFont: FONT_KALAM,
        labelSize: 16,
        labelWeight: 400,
        labelLine: 20,
        subFont: FONT_KALAM,
        subSize: 14,
        subLine: 18,
      }
    : {
        labelFont: FONT_GEIST,
        labelSize: 14,
        labelWeight: 500,
        labelLine: 19,
        subFont: FONT_GEIST,
        subSize: 13,
        subLine: 18,
      };
}

/** Encre d'un texte selon sa provenance (principe 4 de la charte). */
export function inkOf(origin: "croquis" | "ajout", colors: DiagramColors) {
  return origin === "croquis" ? colors.userInk : colors.set.foreground;
}

// Petit crayon (grille de 12 px), indice non coloré de ce qui vient du
// croquis de l'utilisateur. Le chemin commence par « M0 9 ».
const PENCIL = "M0 9L7 2L10 5L3 12L0 12Z M8 1L9 0L12 3L11 4Z";

export function drawPencil(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string,
  size = 10,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 12, size / 12);
  ctx.fillStyle = color;
  ctx.fill(new Path2D(PENCIL));
  ctx.restore();
}

/**
 * Libellé et sous-ligne d'un nœud, centrés verticalement dans sa boîte,
 * alignés à gauche avec une marge de `pad`.
 */
export function drawNodeText(
  ctx: CanvasRenderingContext2D,
  node: DiagramNode,
  box: { x: number; y: number; w: number; h: number },
  style: TextStyle,
  colors: DiagramColors,
  pad = 14,
) {
  // Le crayon de provenance occupe le coin haut droit : seule la place des
  // libellés est réduite d'autant, la sous-ligne est plus bas.
  const width = box.w - pad * 2 - 8;
  const labelFont = `${style.labelWeight} ${style.labelSize}px ${style.labelFont}`;
  const subFont = `400 ${style.subSize}px ${style.subFont}`;
  ctx.font = labelFont;
  const lines = wrapLabel(node.label, width, (t) => ctx.measureText(t).width);
  const second = node.person ?? node.sub;
  ctx.font = subFont;
  const subLines = second
    ? wrapLabel(second, width + 8, (t) => ctx.measureText(t).width, 1)
    : [];

  const blockHeight =
    lines.length * style.labelLine + subLines.length * style.subLine;
  let y = box.y + (box.h - blockHeight) / 2 + style.labelSize * 0.95;

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = labelFont;
  ctx.fillStyle = inkOf(node.origin, colors);
  for (const line of lines) {
    ctx.fillText(line, box.x + pad, y);
    y += style.labelLine;
  }
  ctx.font = subFont;
  ctx.fillStyle = colors.set.mutedForeground;
  for (const line of subLines) {
    ctx.fillText(line, box.x + pad, y - (style.labelLine - style.subLine));
    y += style.subLine;
  }
}

/** Libellé de lien posé sur un liseré de la couleur du fond. */
export function drawLinkLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  at: [number, number],
  font: string,
  colors: DiagramColors,
) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = colors.set.background;
  ctx.strokeText(text, at[0], at[1]);
  ctx.fillStyle = colors.set.mutedForeground;
  ctx.fillText(text, at[0], at[1]);
  ctx.restore();
}

/** Angle du dernier segment d'une route, pour orienter la pointe. */
export function endAngle(points: [number, number][]) {
  const [x1, y1] = points[points.length - 2] ?? [0, 0];
  const [x2, y2] = points[points.length - 1] ?? [0, 0];
  return Math.atan2(y2 - y1, x2 - x1);
}

export function drawHeader(
  ctx: CanvasRenderingContext2D,
  title: string,
  labels: DiagramLabels,
  colors: DiagramColors,
) {
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.font = `600 11px ${FONT_GEIST}`;
  ctx.fillStyle = colors.set.faint;
  ctx.fillText(labels.kicker.toLocaleUpperCase(), 24, 30);
  if (title) {
    ctx.font = `500 22px ${FONT_NEWSREADER}`;
    ctx.fillStyle = colors.set.foreground;
    ctx.fillText(title, 24, 60);
  }
  ctx.restore();
}

/** Légende de provenance, en pied de schéma. */
export function drawLegend(
  ctx: CanvasRenderingContext2D,
  height: number,
  labels: DiagramLabels,
  colors: DiagramColors,
) {
  const y = height - 22;
  ctx.save();
  ctx.font = `400 13px ${FONT_GEIST}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  let x = 24;
  ctx.fillStyle = colors.userInk;
  ctx.beginPath();
  ctx.roundRect(x, y - 5, 10, 10, 2);
  ctx.fill();
  drawPencil(ctx, x + 14, y - 5, colors.userInk);
  ctx.fillStyle = colors.set.mutedForeground;
  ctx.fillText(labels.legendSketch, x + 30, y);
  x += 30 + ctx.measureText(labels.legendSketch).width + 24;

  ctx.fillStyle = colors.set.foreground;
  ctx.beginPath();
  ctx.roundRect(x, y - 5, 10, 10, 2);
  ctx.fill();
  ctx.fillStyle = colors.set.mutedForeground;
  ctx.fillText(labels.legendAdded, x + 16, y);
  ctx.restore();
}
