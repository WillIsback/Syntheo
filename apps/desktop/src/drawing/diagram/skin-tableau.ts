// Style « Tableau » : tracé à main levée, dans l'esprit d'un tableau blanc,
// sans en copier l'identité. Règles : etudes/moteur-draw-deux-styles/
// 3-rendu-tableau.md (rough.js à graine fixe, rugosité 1, `preserveVertices`,
// hachures seulement hors texte, jamais de remplissage `dots`, qui ignore la
// graine). Les rayons de la charte sont gardés (10 et 14 px).

import rough from "roughjs";

import { type DiagramColors, mixColor } from "./colors";
import {
  drawLinkLabel,
  drawNodeText,
  drawPencil,
  endAngle,
  iconInk,
  type TextStyle,
} from "./paint";
import type {
  DiagramBox,
  DiagramLink,
  DiagramNode,
  DiagramScene,
} from "./scene";

type Generator = ReturnType<typeof rough.generator>;
type Drawable = ReturnType<Generator["path"]>;

const generator: Generator = rough.generator();

const BASE = {
  roughness: 1,
  bowing: 1,
  preserveVertices: true,
} as const;

function roundedRect(x: number, y: number, w: number, h: number, r: number) {
  return [
    `M${x + r} ${y}`,
    `H${x + w - r}`,
    `Q${x + w} ${y} ${x + w} ${y + r}`,
    `V${y + h - r}`,
    `Q${x + w} ${y + h} ${x + w - r} ${y + h}`,
    `H${x + r}`,
    `Q${x} ${y + h} ${x} ${y + h - r}`,
    `V${y + r}`,
    `Q${x} ${y} ${x + r} ${y}`,
    "Z",
  ].join(" ");
}

function ellipsePath(x: number, y: number, w: number, h: number) {
  const rx = w / 2;
  const ry = h / 2;
  return `M${x} ${y + ry} A${rx} ${ry} 0 1 0 ${x + w} ${y + ry} A${rx} ${ry} 0 1 0 ${x} ${y + ry} Z`;
}

/** Dessine un tracé rough : remplissages pleins, puis traits et hachures. */
function paint(
  ctx: CanvasRenderingContext2D,
  drawable: Drawable,
  dash: number[] = [],
) {
  for (const info of generator.toPaths(drawable)) {
    const path = new Path2D(info.d);
    if (info.fill && info.fill !== "none") {
      ctx.fillStyle = info.fill;
      ctx.fill(path);
    }
    if (info.stroke && info.stroke !== "none") {
      ctx.save();
      ctx.setLineDash(dash);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = info.stroke;
      ctx.lineWidth = info.strokeWidth;
      ctx.stroke(path);
      ctx.restore();
    }
  }
}

export function drawGroupTableau(
  ctx: CanvasRenderingContext2D,
  label: string,
  origin: "croquis" | "ajout",
  box: DiagramBox,
  colors: DiagramColors,
  text: TextStyle,
) {
  const tone = box.tone === undefined ? undefined : colors.tones[box.tone];
  const ink = tone ? tone.stroke : colors.set.faint;
  const ground = colors.set.background;
  const hatchRatio = colors.mode === "light" ? 0.32 : 0.4;
  const d = roundedRect(box.x, box.y, box.w, box.h, 14);
  paint(
    ctx,
    generator.path(d, {
      ...BASE,
      seed: box.seed,
      stroke: ink,
      strokeWidth: 1.3,
      fill: mixColor(ink, ground, hatchRatio),
      fillStyle: "hachure",
      hachureAngle: -41,
      hachureGap: 10,
      fillWeight: 1,
    }),
  );
  ctx.save();
  ctx.font = `700 ${text.labelSize}px ${text.labelFont}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  // Liseré du fond : les hachures ne passent jamais sous un libellé.
  ctx.lineJoin = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = ground;
  ctx.strokeText(label, box.x + 16, box.y + 30);
  ctx.fillStyle = origin === "croquis" ? colors.userInk : colors.set.foreground;
  ctx.fillText(label, box.x + 16, box.y + 30);
  ctx.restore();
}

export function drawNodeTableau(
  ctx: CanvasRenderingContext2D,
  node: DiagramNode,
  box: DiagramBox,
  colors: DiagramColors,
  text: TextStyle,
) {
  const { set } = colors;
  const tone = box.tone === undefined ? undefined : colors.tones[box.tone];
  let stroke = set.foreground;
  let fill = set.card;
  let width = 1.6;
  if (node.kind === "note") {
    stroke = set.alertForeground;
    fill = set.alert;
  } else if (node.weight === "fort") {
    stroke = set.primary;
    fill = set.accent;
    width = 1.8;
  } else if (tone) {
    stroke = tone.stroke;
    fill = tone.fill;
  }
  const d =
    node.kind === "circle"
      ? ellipsePath(box.x, box.y, box.w, box.h)
      : roundedRect(box.x, box.y, box.w, box.h, node.kind === "note" ? 6 : 10);
  paint(
    ctx,
    generator.path(d, {
      ...BASE,
      seed: box.seed,
      stroke,
      strokeWidth: width,
      fill,
      fillStyle: "solid",
    }),
  );
  drawNodeText(ctx, node, box, text, colors, 16, iconInk(node, box, colors));
  if (node.origin === "croquis") {
    drawPencil(ctx, box.x + box.w - 20, box.y + 9, colors.userInk);
  }
}

export function drawLinkTableau(
  ctx: CanvasRenderingContext2D,
  link: DiagramLink,
  colors: DiagramColors,
  scene: DiagramScene,
  text: TextStyle,
  seed: number,
) {
  const color = colors.set.mutedForeground;
  const options = { ...BASE, seed, stroke: color, strokeWidth: 1.6 };
  const dash = link.stroke === "pointillé" ? [6, 6] : [];
  paint(ctx, generator.linearPath(link.points, options), dash);

  const [x, y] = link.points[link.points.length - 1] ?? [0, 0];
  const fromNote = scene.nodes.find((n) => n.id === link.from)?.kind === "note";
  if (fromNote) {
    paint(
      ctx,
      generator.path(ellipsePath(x - 3, y - 3, 6, 6), {
        ...options,
        roughness: 0.4,
      }),
    );
  } else {
    // Pointe ouverte : deux traits de 11,5 px à ±27°.
    const angle = endAngle(link.points);
    for (const side of [-1, 1]) {
      paint(
        ctx,
        generator.line(
          x,
          y,
          x - 11.5 * Math.cos(angle + side * 0.47),
          y - 11.5 * Math.sin(angle + side * 0.47),
          { ...options, seed: seed + side + 2 },
        ),
      );
    }
  }

  if (link.label && link.labelAt) {
    drawLinkLabel(
      ctx,
      link.label,
      link.labelAt,
      `400 ${text.subSize}px ${text.subFont}`,
      colors,
    );
  }
}
