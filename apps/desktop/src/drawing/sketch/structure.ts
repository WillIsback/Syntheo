// Structure d'un croquis, recalculée après chaque geste : extrémités de flèche
// accrochées aux formes, textes rattachés à la forme qui les contient, textes
// devenus libellés de flèche. Les seuils viennent de la spec (§ 2.1).
import type { SketchElement, SketchShape } from "./scene";

export const SNAP_DISTANCE = 12;
export const LABEL_DISTANCE = 16;
const MAX_ALT_TEXTS = 6;

type Point = { x: number; y: number };
type Arrow = Extract<SketchElement, { type: "arrow" }>;
type Text = Extract<SketchElement, { type: "text" }>;

function isShape(element: SketchElement): element is SketchShape {
  return element.type === "rect" || element.type === "ellipse";
}

/** Distance d'un point au contour plein d'une forme (0 à l'intérieur). */
export function distanceToShape(p: Point, shape: SketchShape): number {
  if (shape.type === "rect") {
    const dx = Math.max(shape.x - p.x, 0, p.x - (shape.x + shape.w));
    const dy = Math.max(shape.y - p.y, 0, p.y - (shape.y + shape.h));
    return Math.hypot(dx, dy);
  }
  const rx = shape.w / 2;
  const ry = shape.h / 2;
  if (rx === 0 || ry === 0) return Infinity;
  const cx = shape.x + rx;
  const cy = shape.y + ry;
  const k = Math.hypot((p.x - cx) / rx, (p.y - cy) / ry);
  if (k <= 1) return 0;
  // Approximation suffisante pour un seuil de quelques pixels.
  return (k - 1) * Math.min(rx, ry);
}

function area(shape: SketchShape) {
  return shape.w * shape.h;
}

/** La plus petite forme à moins de `max` px du point, sinon `undefined`. */
export function shapeNear(
  p: Point,
  shapes: SketchShape[],
  max: number,
): SketchShape | undefined {
  let best: SketchShape | undefined;
  for (const shape of shapes) {
    if (distanceToShape(p, shape) > max) continue;
    if (!best || area(shape) < area(best)) best = shape;
  }
  return best;
}

export function textCenter(text: Text): Point {
  return { x: text.x + (text.w ?? 0) / 2, y: text.y + (text.h ?? 0) / 2 };
}

function distanceToSegment(p: Point, a: Arrow): number {
  const vx = a.x2 - a.x1;
  const vy = a.y2 - a.y1;
  const len2 = vx * vx + vy * vy;
  const t =
    len2 === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p.x - a.x1) * vx + (p.y - a.y1) * vy) / len2),
        );
  return Math.hypot(p.x - (a.x1 + t * vx), p.y - (a.y1 + t * vy));
}

function without<T extends object, K extends keyof T>(value: T, key: K): T {
  const { [key]: _drop, ...rest } = value;
  return rest as T;
}

export function linkStructure(elements: SketchElement[]): SketchElement[] {
  const shapes = elements.filter(isShape);
  const arrows = elements.filter((e): e is Arrow => e.type === "arrow");

  const labelOf = new Map<string, string>();
  const labelled = new Set<string>();
  for (const element of elements) {
    if (element.type !== "text") continue;
    const center = textCenter(element);
    // Un texte dans une forme lui appartient, même près d'une flèche.
    if (shapeNear(center, shapes, 0)) continue;
    let best: { arrow: Arrow; d: number } | undefined;
    for (const arrow of arrows) {
      const d = distanceToSegment(center, arrow);
      if (d <= LABEL_DISTANCE && (!best || d < best.d)) best = { arrow, d };
    }
    if (best && !labelOf.has(best.arrow.id)) {
      labelOf.set(best.arrow.id, element.id);
      labelled.add(element.id);
    }
  }

  return elements.map((element) => {
    if (element.type === "text") {
      const host = labelled.has(element.id)
        ? undefined
        : shapeNear(textCenter(element), shapes, 0);
      return host ? { ...element, in: host.id } : without(element, "in");
    }
    if (element.type === "arrow") {
      let next: Arrow = element;
      const from = shapeNear({ x: next.x1, y: next.y1 }, shapes, SNAP_DISTANCE);
      const to = shapeNear({ x: next.x2, y: next.y2 }, shapes, SNAP_DISTANCE);
      next = from ? { ...next, from: from.id } : without(next, "from");
      next = to ? { ...next, to: to.id } : without(next, "to");
      const label = labelOf.get(next.id);
      next = label ? { ...next, label } : without(next, "label");
      return next;
    }
    return element;
  });
}

/** Textes du croquis, pour le texte alternatif de l'image (« Dessin : … »). */
export function describeSketch(elements: SketchElement[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const element of elements) {
    if (element.type !== "text") continue;
    const text = element.text.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length === MAX_ALT_TEXTS) break;
  }
  return out;
}
