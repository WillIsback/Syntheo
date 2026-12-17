// Description en texte d'un croquis, pour le modèle (spec § 4.1) : formes
// numérotées, contenance, flèches et libellés, textes libres placés par
// rapport à la forme la plus proche, nombre de traits libres. Elle part avec
// le repère `[Image N]` de la synthèse et sert d'entrée à la passe « mise au
// propre » ; un modèle sans vision garde ainsi les mots et la structure.
import type {
  SketchElement,
  SketchInk,
  SketchScene,
  SketchShape,
} from "../sketch/scene";
import {
  distanceToShape,
  SNAP_DISTANCE,
  textCenter,
} from "../sketch/structure";

const MAX_LINES = 80;
/** Distance d'un bout de flèche libre au texte libre qu'il désigne. */
const FREE_END_DISTANCE = 80;
/** Distance où un bout non accroché vise une forme (comme le squelette). */
const AIM_DISTANCE = 40;
const CHAR_WIDTH = 8;
const LINE_HEIGHT = 20;

type Text = Extract<SketchElement, { type: "text" }>;
type Arrow = Extract<SketchElement, { type: "arrow" }>;

const INK_MASCULINE: Record<SketchInk, string> = {
  green: "",
  black: " noir",
  red: " rouge",
  ochre: " ocre",
};
const INK_FEMININE: Record<SketchInk, string> = {
  green: "",
  black: " noire",
  red: " rouge",
  ochre: " ocre",
};

export function isShape(element: SketchElement): element is SketchShape {
  return element.type === "rect" || element.type === "ellipse";
}

/**
 * Texte du croquis sans espaces en trop ; les lignes écrites sont gardées
 * telles quelles (issue 991), les lignes vides retirées.
 */
export function clean(value: string): string {
  return value
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function quote(value: string): string {
  return `« ${value} »`;
}

function joinIds(ids: string[]): string {
  if (ids.length < 2) return ids.join("");
  return `${ids.slice(0, -1).join(", ")} et ${ids[ids.length - 1]}`;
}

export function contains(outer: SketchShape, inner: SketchShape): boolean {
  return (
    outer !== inner &&
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h &&
    inner.w * inner.h < outer.w * outer.h
  );
}

/** Place d'un point par rapport au cadre d'une forme. */
function placeOf(p: { x: number; y: number }, shape: SketchShape, id: string) {
  const dx =
    p.x < shape.x ? p.x - shape.x : Math.max(0, p.x - (shape.x + shape.w));
  const dy =
    p.y < shape.y ? p.y - shape.y : Math.max(0, p.y - (shape.y + shape.h));
  if (dx === 0 && dy === 0) return `dans ${id}`;
  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy < 0 ? `au-dessus de ${id}` : `au-dessous de ${id}`;
  }
  return dx < 0 ? `à gauche de ${id}` : `à droite de ${id}`;
}

export function describeSketchForModel(scene: SketchScene): {
  lines: string[];
  strokes: number;
} {
  const elements = scene.elements;
  const shapes = elements.filter(isShape);
  const shortId = new Map<string, string>();
  let rects = 0;
  let ellipses = 0;
  for (const shape of shapes) {
    shortId.set(
      shape.id,
      shape.type === "rect" ? `r${++rects}` : `o${++ellipses}`,
    );
  }

  const texts = elements.filter((e): e is Text => e.type === "text");
  const byId = new Map(elements.map((e) => [e.id, e]));
  const arrowLabels = new Set(
    elements.flatMap((e) => (e.type === "arrow" && e.label ? [e.label] : [])),
  );
  const textsIn = new Map<string, Text[]>();
  const freeTexts: Text[] = [];
  for (const t of texts) {
    if (!clean(t.text) || arrowLabels.has(t.id)) continue;
    if (t.in && shortId.has(t.in)) {
      textsIn.set(t.in, [...(textsIn.get(t.in) ?? []), t]);
    } else {
      freeTexts.push(t);
    }
  }

  const lines: string[] = [];
  for (const shape of shapes) {
    const id = shortId.get(shape.id)!;
    const inks = shape.type === "rect" ? INK_MASCULINE : INK_FEMININE;
    const labels = [...(textsIn.get(shape.id) ?? [])]
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((t) => quote(clean(t.text)));
    // Enfant direct : la plus petite forme qui le contient est `shape`.
    const children = shapes.filter((other) => {
      if (!contains(shape, other)) return false;
      return !shapes.some(
        (mid) => mid !== shape && contains(shape, mid) && contains(mid, other),
      );
    });
    let line = `${shape.type === "rect" ? "rectangle" : "ellipse"} ${id}${inks[shape.ink]}`;
    if (labels.length) line += ` ${labels.join(", ")}`;
    if (children.length) {
      line += `, contient ${joinIds(children.map((c) => shortId.get(c.id)!))}`;
    }
    lines.push(line);
  }

  for (const element of elements) {
    if (element.type !== "arrow") continue;
    lines.push(arrowLine(element, shortId, byId, freeTexts, shapes));
  }

  for (const t of freeTexts) {
    let line = `texte${INK_MASCULINE[t.ink]} ${quote(clean(t.text))}`;
    const center = textCenter(t);
    let nearest: { shape: SketchShape; d: number } | undefined;
    for (const shape of shapes) {
      const d = distanceToShape(center, shape);
      if (!nearest || d < nearest.d) nearest = { shape, d };
    }
    if (nearest) {
      line += ` ${placeOf(center, nearest.shape, shortId.get(nearest.shape.id)!)}`;
    }
    lines.push(line);
  }

  const strokes = elements.filter((e) => e.type === "stroke").length;
  if (strokes) {
    lines.push(strokes === 1 ? "1 trait libre" : `${strokes} traits libres`);
  }

  if (lines.length > MAX_LINES) {
    const rest = lines.length - MAX_LINES;
    return {
      lines: [...lines.slice(0, MAX_LINES), `… ${rest} éléments de plus`],
      strokes,
    };
  }
  return { lines, strokes };
}

/**
 * Forme visée par un bout non accroché, comme `aimedAt` du squelette : dans
 * un cadre (ou sur son bord), hors de ses boîtes, le cadre ; sinon la boîte
 * la plus proche, à `max` au plus.
 */
function aimer(shapes: SketchShape[], shortId: Map<string, string>) {
  const frames = shapes.filter((s) =>
    shapes.some((o) => o !== s && contains(s, o)),
  );
  const leaves = shapes.filter((s) => !frames.includes(s));
  return (p: { x: number; y: number }, max: number, except?: string) => {
    if (!leaves.some((s) => distanceToShape(p, s) === 0)) {
      const frame = frames
        .filter((f) => distanceToShape(p, f) <= SNAP_DISTANCE)
        .sort((a, b) => a.w * a.h - b.w * b.h)[0];
      const id = frame && shortId.get(frame.id);
      if (id && id !== except) return id;
    }
    let best: { id: string; d: number } | undefined;
    for (const s of leaves) {
      const id = shortId.get(s.id);
      const d = distanceToShape(p, s);
      if (id && id !== except && d <= max && (!best || d < best.d)) {
        best = { id, d };
      }
    }
    return best?.id;
  };
}

/** Texte libre le plus proche d'un point, s'il est assez près. */
function textNear(p: { x: number; y: number }, texts: Text[]) {
  let best: { text: Text; d: number } | undefined;
  for (const t of texts) {
    const w = t.w ?? clean(t.text).length * CHAR_WIDTH;
    const h = t.h ?? LINE_HEIGHT;
    const dx = Math.max(t.x - p.x, 0, p.x - (t.x + w));
    const dy = Math.max(t.y - p.y, 0, p.y - (t.y + h));
    const d = Math.hypot(dx, dy);
    if (d <= FREE_END_DISTANCE && (!best || d < best.d)) best = { text: t, d };
  }
  return best ? quote(clean(best.text.text)) : undefined;
}

function arrowLine(
  arrow: Arrow,
  shortId: Map<string, string>,
  byId: Map<string, SketchElement>,
  freeTexts: Text[],
  shapes: SketchShape[],
): string {
  // Bout sans forme : le texte libre qu'il désigne, comme au stylet où les
  // cadres sont des traits ; sinon la forme qu'il vise, comme le squelette
  // (issue 987).
  const aim = aimer(shapes, shortId);
  const start = { x: arrow.x1, y: arrow.y1 };
  const end = { x: arrow.x2, y: arrow.y2 };
  let from =
    (arrow.from ? shortId.get(arrow.from) : undefined) ??
    textNear(start, freeTexts) ??
    aim(start, AIM_DISTANCE);
  let to =
    (arrow.to ? shortId.get(arrow.to) : undefined) ??
    textNear(end, freeTexts) ??
    aim(end, AIM_DISTANCE, from);
  // Aucune flèche jetée : comme le squelette, un départ libre part de la
  // forme la plus proche ; une flèche sans bout relie les plus proches.
  if (!from && !to) to = aim(end, Number.POSITIVE_INFINITY);
  if (!from && to) from = aim(start, Number.POSITIVE_INFINITY, to);
  // Sans départ, le squelette n'en fait rien : la flèche reste isolée.
  // Issue 990 : un trait sans pointe reste une liaison, sans sens ; deux
  // pointes, un sens dans les deux directions.
  const heads = arrow.heads ?? "end";
  let line =
    heads === "none"
      ? `trait${INK_MASCULINE[arrow.ink]}`
      : `flèche${heads === "both" ? " double" : ""}${INK_FEMININE[arrow.ink]}`;
  const sign = heads === "none" ? "—" : heads === "both" ? "↔" : "→";
  if (from && to) line += ` ${from} ${sign} ${to}`;
  else if (from) line += ` depuis ${from}`;
  else line += heads === "none" ? " isolé" : " isolée";
  const label = arrow.label ? byId.get(arrow.label) : undefined;
  if (label?.type === "text" && clean(label.text)) {
    line += ` ${quote(clean(label.text))}`;
  }
  if (heads === "none") line += " (liaison sans sens)";
  return line;
}

/** Bloc joint au repère de l'image dans la synthèse (§ 4.1). */
export function formatSketchDescription(
  marker: string,
  lines: string[],
): string {
  if (!lines.length) return `${marker} (croquis de l'utilisateur, vide)`;
  return `${marker} (croquis de l'utilisateur ; éléments dessinés :\n${lines
    .map((line) => `- ${line}`)
    .join("\n")})`;
}
