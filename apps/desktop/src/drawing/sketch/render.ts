// Rendu d'un croquis sur un contexte Canvas 2D : à l'écran pendant le tracé,
// et hors écran pour le PNG enregistré. Le croquis garde le trait de
// l'utilisateur (spec § 2.1) : aucun style Diagramme ou Tableau ici.
import { getStroke } from "perfect-freehand";

import { inkColor, type SketchMode } from "./ink";
import type { SketchElement } from "./scene";

export const SKETCH_FONT =
  '400 16px "Geist Variable", "Geist", system-ui, sans-serif';
export const SKETCH_LINE_HEIGHT = 20;
const SHAPE_WIDTH = 2;

export type DrawSketchOptions = {
  mode: SketchMode;
  /** Fond plein (PNG) ; l'écran garde le fond de la note. */
  paper?: { color: string; width: number; height: number };
  highlight?: ReadonlySet<string>;
  highlightColor?: string;
  /** Liseré entre le halo et le trait (QA 0.10.0-19) : la couleur du fond. */
  highlightGap?: string;
};

/** Contour d'un trait libre, pression du stylet ou simulée à la souris. */
export function strokeOutline(
  points: [number, number, number][],
  size: number,
  simulatePressure: boolean,
) {
  return getStroke(points, {
    size: size * 2.2,
    thinning: 0.55,
    smoothing: 0.5,
    streamline: 0.4,
    simulatePressure,
    last: true,
  });
}

function fillOutline(ctx: CanvasRenderingContext2D, outline: number[][]) {
  const [first, ...rest] = outline;
  if (!first) return;
  ctx.beginPath();
  ctx.moveTo(first[0]!, first[1]!);
  rest.forEach((point, i) => {
    const next = rest[i + 1] ?? first;
    ctx.quadraticCurveTo(
      point[0]!,
      point[1]!,
      (point[0]! + next[0]!) / 2,
      (point[1]! + next[1]!) / 2,
    );
  });
  ctx.closePath();
  ctx.fill();
}

function arrowHead(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(x2, y2);
    ctx.lineTo(
      x2 - 12 * Math.cos(angle + side * 0.5),
      y2 - 12 * Math.sin(angle + side * 0.5),
    );
  }
  ctx.stroke();
}

/** Pointillé des ajouts du modèle reportés dans le croquis. */
const AJOUT_DASH = [6, 5];

function drawElement(
  ctx: CanvasRenderingContext2D,
  element: SketchElement,
  color: string,
  extra: number,
) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = SHAPE_WIDTH + extra;
  if (element.type !== "text" && element.type !== "stroke") {
    ctx.setLineDash(element.origin === "ajout" ? AJOUT_DASH : []);
  }
  switch (element.type) {
    case "rect":
      ctx.beginPath();
      ctx.roundRect(element.x, element.y, element.w, element.h, 6);
      ctx.stroke();
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(
        element.x + element.w / 2,
        element.y + element.h / 2,
        element.w / 2,
        element.h / 2,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      break;
    case "arrow":
      ctx.beginPath();
      ctx.moveTo(element.x1, element.y1);
      ctx.lineTo(element.x2, element.y2);
      ctx.stroke();
      // Issue 990 : aucune, une ou deux pointes.
      if (element.heads !== "none") {
        arrowHead(ctx, element.x1, element.y1, element.x2, element.y2);
      }
      if (element.heads === "both") {
        arrowHead(ctx, element.x2, element.y2, element.x1, element.y1);
      }
      break;
    case "text":
      ctx.font = SKETCH_FONT;
      ctx.textBaseline = "top";
      // Issue 991 : une ligne écrite par ligne peinte.
      element.text.split("\n").forEach((line, i) => {
        ctx.fillText(line, element.x, element.y + 2 + i * SKETCH_LINE_HEIGHT);
      });
      break;
    case "stroke":
      fillOutline(
        ctx,
        strokeOutline(element.points, element.size + extra / 2, false),
      );
      break;
  }
}

export function drawSketch(
  ctx: CanvasRenderingContext2D,
  elements: readonly SketchElement[],
  options: DrawSketchOptions,
) {
  ctx.save();
  if (options.paper) {
    ctx.fillStyle = options.paper.color;
    ctx.fillRect(0, 0, options.paper.width, options.paper.height);
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const element of elements) {
    if (options.highlight?.has(element.id) && options.highlightColor) {
      if (options.highlightGap) {
        // Halo large, puis liseré du fond : l'encre ne s'y fond jamais.
        drawElement(ctx, element, options.highlightColor, 10);
        drawElement(ctx, element, options.highlightGap, 4);
      } else {
        drawElement(ctx, element, options.highlightColor, 6);
      }
    }
    drawElement(ctx, element, inkColor(element.ink, options.mode), 0);
  }
  ctx.restore();
}
