// Gestes de la surface de dessin, sans DOM : un geste commence au
// pointerdown, suit les pointermove et rend, au pointerup, les nouveaux
// éléments de la scène (ou `null` s'il n'a rien produit).
import type {
  ArrowHeads,
  SketchElement,
  SketchInk,
  SketchShape,
} from "./scene";
import { linkStructure, shapeNear, SNAP_DISTANCE } from "./structure";

export type SketchTool =
  | "select"
  | "pen"
  | "rect"
  | "ellipse"
  | "arrow"
  | "text"
  | "eraser";

export type GesturePoint = {
  x: number;
  y: number;
  /** Pression du stylet ; absente ou 0,5 à la souris. */
  pressure?: number;
  shift?: boolean;
};

export type GestureContext = {
  tool: SketchTool;
  ink: SketchInk;
  elements: readonly SketchElement[];
  newId: () => string;
  penSize?: number;
  /** Pointes de la prochaine flèche (issue 990) ; absent : une pointe. */
  arrowHeads?: ArrowHeads;
};

const MIN_DRAG = 3;
const HIT = 6;

function isShape(e: SketchElement): e is SketchShape {
  return e.type === "rect" || e.type === "ellipse";
}

function segmentDistance(
  p: GesturePoint,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - ax) * vx + (p.y - ay) * vy) / len2));
  return Math.hypot(p.x - (ax + t * vx), p.y - (ay + t * vy));
}

/** Le pointeur touche-t-il l'élément (gomme) ? */
export function hitElement(element: SketchElement, p: GesturePoint): boolean {
  switch (element.type) {
    case "rect": {
      const { x, y, w, h } = element;
      const inOuter =
        p.x >= x - HIT &&
        p.x <= x + w + HIT &&
        p.y >= y - HIT &&
        p.y <= y + h + HIT;
      const inInner =
        p.x > x + HIT &&
        p.x < x + w - HIT &&
        p.y > y + HIT &&
        p.y < y + h - HIT;
      return inOuter && !inInner;
    }
    case "ellipse": {
      const rx = element.w / 2;
      const ry = element.h / 2;
      if (rx === 0 || ry === 0) return false;
      const k = Math.hypot(
        (p.x - element.x - rx) / rx,
        (p.y - element.y - ry) / ry,
      );
      return Math.abs(k - 1) * Math.min(rx, ry) <= HIT;
    }
    case "arrow":
      return (
        segmentDistance(p, element.x1, element.y1, element.x2, element.y2) <=
        HIT
      );
    case "text":
      return (
        p.x >= element.x &&
        p.x <= element.x + (element.w ?? 0) &&
        p.y >= element.y &&
        p.y <= element.y + (element.h ?? 0)
      );
    case "stroke":
      return element.points.some(([x, y], i) => {
        const [nx, ny] = element.points[i + 1] ?? [x, y];
        return segmentDistance(p, x, y, nx, ny) <= HIT + element.size;
      });
  }
}

export function beginGesture(context: GestureContext, start: GesturePoint) {
  const { tool, ink, elements } = context;
  const shapes = elements.filter(isShape);
  let current = start;
  const points: [number, number, number][] = [
    [start.x, start.y, start.pressure ?? 0.5],
  ];
  const erased = new Set<string>();

  const erase = (p: GesturePoint) => {
    for (const element of elements)
      if (hitElement(element, p)) erased.add(element.id);
  };
  if (tool === "eraser") erase(start);

  function box() {
    let w = current.x - start.x;
    let h = current.y - start.y;
    if (current.shift) {
      const side = Math.max(Math.abs(w), Math.abs(h));
      w = Math.sign(w || 1) * side;
      h = Math.sign(h || 1) * side;
    }
    return {
      x: Math.min(start.x, start.x + w),
      y: Math.min(start.y, start.y + h),
      w: Math.abs(w),
      h: Math.abs(h),
    };
  }

  function draft(): SketchElement | null {
    const id = "brouillon";
    switch (tool) {
      case "rect":
      case "ellipse": {
        const b = box();
        if (b.w < MIN_DRAG && b.h < MIN_DRAG) return null;
        return { id, type: tool, ink, ...b };
      }
      case "arrow":
        if (Math.hypot(current.x - start.x, current.y - start.y) < MIN_DRAG * 3)
          return null;
        return {
          id,
          type: "arrow",
          ink,
          x1: start.x,
          y1: start.y,
          x2: current.x,
          y2: current.y,
          ...(context.arrowHeads && context.arrowHeads !== "end"
            ? { heads: context.arrowHeads }
            : {}),
        };
      case "pen":
        return {
          id,
          type: "stroke",
          ink,
          size: context.penSize ?? 3,
          points: [...points],
        };
      default:
        return null;
    }
  }

  return {
    move(p: GesturePoint) {
      current = p;
      if (tool === "pen") points.push([p.x, p.y, p.pressure ?? 0.5]);
      if (tool === "eraser") erase(p);
    },
    /** Élément en cours de tracé, pour l'aperçu. */
    draft,
    /** Formes visées par une flèche, éléments sous la gomme. */
    highlight(): Set<string> {
      if (tool === "eraser") return new Set(erased);
      if (tool !== "arrow") return new Set();
      const ends = [start, current]
        .map((p) => shapeNear(p, shapes, SNAP_DISTANCE)?.id)
        .filter((id): id is string => Boolean(id));
      return new Set(ends);
    },
    end(): SketchElement[] | null {
      if (tool === "eraser") {
        if (erased.size === 0) return null;
        return linkStructure(elements.filter((e) => !erased.has(e.id)));
      }
      const element = draft();
      if (!element) return null;
      return linkStructure([...elements, { ...element, id: context.newId() }]);
    },
  };
}

export type Gesture = ReturnType<typeof beginGesture>;
