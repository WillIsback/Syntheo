// Style « Diagramme » (défaut) : net et calme, dans la charte Thé vert.
// Règles : etudes/moteur-draw-deux-styles/4-rendu-pro.md (fond `card`, filet
// `input` de 1 px, rayons 10 et 14, aucune ombre, flèches
// `muted-foreground` de 1,5 px à coudes arrondis, pointe en chevron ouvert).

import { type DiagramColors, mixColor } from "./colors";
import {
  drawLinkLabel,
  drawNodeText,
  drawPencil,
  endAngle,
  iconInk,
  FONT_GEIST,
  type TextStyle,
} from "./paint";
import type {
  DiagramBox,
  DiagramLink,
  DiagramNode,
  DiagramScene,
} from "./scene";

function nodeColors(node: DiagramNode, box: DiagramBox, colors: DiagramColors) {
  const { set } = colors;
  if (node.kind === "note") {
    return { fill: set.alert, stroke: set.alertBorder, width: 1 };
  }
  if (node.weight === "fort") {
    return { fill: set.accent, stroke: set.primary, width: 1.5 };
  }
  const tone = box.tone === undefined ? undefined : colors.tones[box.tone];
  return tone
    ? {
        fill: set.card,
        stroke: mixColor(tone.stroke, set.card, 0.35),
        width: 1,
      }
    : { fill: set.card, stroke: set.input, width: 1 };
}

export function drawGroupDiagramme(
  ctx: CanvasRenderingContext2D,
  label: string,
  origin: "croquis" | "ajout",
  box: DiagramBox,
  colors: DiagramColors,
) {
  const tone = box.tone === undefined ? undefined : colors.tones[box.tone];
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 14);
  ctx.fillStyle = tone ? tone.groupFill : colors.set.muted;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = tone
    ? mixColor(tone.stroke, colors.set.background, 0.3)
    : colors.set.border;
  ctx.stroke();
  ctx.font = `600 14px ${FONT_GEIST}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = origin === "croquis" ? colors.userInk : colors.set.foreground;
  ctx.fillText(label, box.x + 16, box.y + 30);
  ctx.restore();
}

export function drawNodeDiagramme(
  ctx: CanvasRenderingContext2D,
  node: DiagramNode,
  box: DiagramBox,
  colors: DiagramColors,
  text: TextStyle,
) {
  const paint = nodeColors(node, box, colors);
  ctx.save();
  ctx.beginPath();
  if (node.kind === "circle") {
    ctx.ellipse(
      box.x + box.w / 2,
      box.y + box.h / 2,
      box.w / 2,
      box.h / 2,
      0,
      0,
      Math.PI * 2,
    );
  } else {
    ctx.roundRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1, 10);
  }
  ctx.fillStyle = paint.fill;
  ctx.fill();
  ctx.lineWidth = paint.width;
  ctx.strokeStyle = paint.stroke;
  ctx.stroke();

  // Barre de catégorie de 3 px, à gauche, pour un nœud teinté.
  const tone = box.tone === undefined ? undefined : colors.tones[box.tone];
  if (tone && node.kind === "box" && node.weight !== "fort") {
    ctx.fillStyle = tone.stroke;
    ctx.beginPath();
    ctx.roundRect(box.x + 6, box.y + 12, 3, box.h - 24, 1.5);
    ctx.fill();
  }
  ctx.restore();

  drawNodeText(ctx, node, box, text, colors, 18, iconInk(node, box, colors));
  if (node.origin === "croquis") {
    drawPencil(ctx, box.x + box.w - 20, box.y + 9, colors.userInk);
  }
}

function roundedPolyline(
  ctx: CanvasRenderingContext2D,
  points: [number, number][],
  radius: number,
) {
  ctx.beginPath();
  const [first, ...rest] = points;
  if (!first) return;
  ctx.moveTo(first[0], first[1]);
  rest.forEach((point, i) => {
    const next = rest[i + 1];
    if (next) ctx.arcTo(point[0], point[1], next[0], next[1], radius);
    else ctx.lineTo(point[0], point[1]);
  });
}

export function drawLinkDiagramme(
  ctx: CanvasRenderingContext2D,
  link: DiagramLink,
  colors: DiagramColors,
  scene: DiagramScene,
) {
  const color = colors.set.mutedForeground;
  ctx.save();
  ctx.lineWidth = 1.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color;
  ctx.setLineDash(link.stroke === "pointillé" ? [4, 4] : []);
  roundedPolyline(ctx, link.points, 8);
  ctx.stroke();
  ctx.setLineDash([]);

  const [x, y] = link.points[link.points.length - 1] ?? [0, 0];
  const fromNote = scene.nodes.find((n) => n.id === link.from)?.kind === "note";
  if (fromNote) {
    // Rattachement d'une note : un œillet, pas de pointe.
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fillStyle = colors.set.background;
    ctx.fill();
    ctx.stroke();
  } else {
    const angle = endAngle(link.points);
    ctx.beginPath();
    for (const side of [-1, 1]) {
      ctx.moveTo(x, y);
      ctx.lineTo(
        x - 7 * Math.cos(angle + side * 0.6),
        y - 7 * Math.sin(angle + side * 0.6),
      );
    }
    ctx.stroke();
  }
  ctx.restore();

  if (link.label && link.labelAt) {
    drawLinkLabel(
      ctx,
      link.label,
      link.labelAt,
      `400 12px ${FONT_GEIST}`,
      colors,
    );
  }
}
