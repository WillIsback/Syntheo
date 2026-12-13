// Outil Sélection du mode Dessin (spec § 11.2), sans DOM : choisir un
// élément, une zone, déplacer, supprimer, redimensionner, recolorer. Chaque
// opération rend une nouvelle liste d'éléments, structure recalculée
// (`linkStructure`), à pousser dans l'historique de la séance.
import type {
  ArrowHeads,
  SketchElement,
  SketchInk,
  SketchShape,
} from "./scene";
import { linkStructure } from "./structure";
import { hitElement } from "./tools";

export type Point = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };
export type Corner = "nw" | "ne" | "sw" | "se";

export const MIN_SHAPE_SIDE = 8;
const HANDLE_RADIUS = 6;

type Arrow = Extract<SketchElement, { type: "arrow" }>;

function isShape(e: SketchElement): e is SketchShape {
  return e.type === "rect" || e.type === "ellipse";
}

export function boundsOf(e: SketchElement): Box {
  switch (e.type) {
    case "rect":
    case "ellipse":
      return { x: e.x, y: e.y, w: e.w, h: e.h };
    case "text":
      return { x: e.x, y: e.y, w: e.w ?? 0, h: e.h ?? 0 };
    case "arrow": {
      const x = Math.min(e.x1, e.x2);
      const y = Math.min(e.y1, e.y2);
      return { x, y, w: Math.abs(e.x2 - e.x1), h: Math.abs(e.y2 - e.y1) };
    }
    case "stroke": {
      const xs = e.points.map((p) => p[0]);
      const ys = e.points.map((p) => p[1]);
      const x = Math.min(...xs) - e.size;
      const y = Math.min(...ys) - e.size;
      return {
        x,
        y,
        w: Math.max(...xs) + e.size - x,
        h: Math.max(...ys) + e.size - y,
      };
    }
  }
}

/** Boîte englobant les éléments donnés, `null` sans élément. */
export function selectionBounds(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
): Box | null {
  const boxes = elements.filter((e) => ids.has(e.id)).map(boundsOf);
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: right - x, h: bottom - y };
}

function inside(inner: Box, outer: Box): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

function contains(box: Box, p: Point): boolean {
  return (
    p.x >= box.x && p.x <= box.x + box.w && p.y >= box.y && p.y <= box.y + box.h
  );
}

/**
 * Élément sous le pointeur : le dernier tracé dont le trait est touché ;
 * sinon la plus petite forme qui contient le point (clic dans une boîte).
 */
export function pickElement(
  elements: readonly SketchElement[],
  p: Point,
): SketchElement | undefined {
  for (let i = elements.length - 1; i >= 0; i--) {
    const element = elements[i]!;
    if (hitElement(element, p)) return element;
  }
  let best: SketchShape | undefined;
  for (const element of elements) {
    if (!isShape(element) || !contains(boundsOf(element), p)) continue;
    if (!best || element.w * element.h < best.w * best.h) best = element;
  }
  return best;
}

/** Éléments entièrement dans le rectangle de sélection. */
export function selectInBox(
  elements: readonly SketchElement[],
  box: Box,
): Set<string> {
  const normal = {
    x: Math.min(box.x, box.x + box.w),
    y: Math.min(box.y, box.y + box.h),
    w: Math.abs(box.w),
    h: Math.abs(box.h),
  };
  return new Set(
    elements.filter((e) => inside(boundsOf(e), normal)).map((e) => e.id),
  );
}

/**
 * Ce que la sélection emporte : une forme, ses textes et tout ce qu'elle
 * contient ; une flèche, son libellé.
 */
export function carriedBy(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
): Set<string> {
  const group = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const element of elements) {
      if (!group.has(element.id)) continue;
      const add = (id: string) => {
        if (!group.has(id)) {
          group.add(id);
          grew = true;
        }
      };
      if (element.type === "arrow" && element.label) add(element.label);
      if (!isShape(element)) continue;
      const box = boundsOf(element);
      for (const other of elements) {
        if (other.id === element.id) continue;
        if (
          (other.type === "text" && other.in === element.id) ||
          inside(boundsOf(other), box)
        ) {
          add(other.id);
        }
      }
    }
  }
  return group;
}

function translate(e: SketchElement, dx: number, dy: number): SketchElement {
  switch (e.type) {
    case "rect":
    case "ellipse":
    case "text":
      return { ...e, x: e.x + dx, y: e.y + dy };
    case "arrow":
      return {
        ...e,
        x1: e.x1 + dx,
        y1: e.y1 + dy,
        x2: e.x2 + dx,
        y2: e.y2 + dy,
      };
    case "stroke":
      return {
        ...e,
        points: e.points.map(
          ([x, y, p]) => [x + dx, y + dy, p] as [number, number, number],
        ),
      };
  }
}

/** Déplace la sélection ; les flèches accrochées à ce qui bouge suivent. */
export function moveElements(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
  dx: number,
  dy: number,
): SketchElement[] {
  const group = carriedBy(elements, ids);
  return linkStructure(
    elements.map((e) => {
      if (group.has(e.id)) return translate(e, dx, dy);
      if (e.type !== "arrow") return e;
      let next: Arrow = e;
      if (e.from && group.has(e.from))
        next = { ...next, x1: e.x1 + dx, y1: e.y1 + dy };
      if (e.to && group.has(e.to))
        next = { ...next, x2: e.x2 + dx, y2: e.y2 + dy };
      return next;
    }),
  );
}

/**
 * Supprime la sélection, avec les textes des formes et les libellés des
 * flèches supprimées. Une flèche accrochée à une forme supprimée reste.
 */
export function deleteElements(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
): SketchElement[] {
  const gone = new Set(ids);
  for (const e of elements) {
    if (!gone.has(e.id)) continue;
    if (e.type === "arrow" && e.label) gone.add(e.label);
  }
  for (const e of elements) {
    if (e.type === "text" && e.in && gone.has(e.in)) gone.add(e.id);
  }
  return linkStructure(elements.filter((e) => !gone.has(e.id)));
}

/** Poignée de coin sous le pointeur. */
export function hitHandle(box: Box, p: Point): Corner | null {
  const corners: [Corner, number, number][] = [
    ["nw", box.x, box.y],
    ["ne", box.x + box.w, box.y],
    ["sw", box.x, box.y + box.h],
    ["se", box.x + box.w, box.y + box.h],
  ];
  for (const [corner, x, y] of corners) {
    if (Math.hypot(p.x - x, p.y - y) <= HANDLE_RADIUS) return corner;
  }
  return null;
}

/**
 * Redimensionne un rectangle ou une ellipse par un coin, le coin opposé
 * fixe ; Maj garde les proportions. Ses textes et les extrémités des
 * flèches accrochées gardent leur place relative.
 */
export function resizeShape(
  elements: readonly SketchElement[],
  id: string,
  corner: Corner,
  p: Point,
  keepRatio: boolean,
): SketchElement[] {
  const shape = elements.find((e) => e.id === id);
  if (!shape || !isShape(shape)) return [...elements];
  const old = boundsOf(shape);
  const west = corner === "nw" || corner === "sw";
  const north = corner === "nw" || corner === "ne";
  const fixedX = west ? old.x + old.w : old.x;
  const fixedY = north ? old.y + old.h : old.y;
  let w = Math.max(MIN_SHAPE_SIDE, west ? fixedX - p.x : p.x - fixedX);
  let h = Math.max(MIN_SHAPE_SIDE, north ? fixedY - p.y : p.y - fixedY);
  if (keepRatio && old.w > 0 && old.h > 0) {
    const scale = Math.max(w / old.w, h / old.h);
    w = Math.max(MIN_SHAPE_SIDE, old.w * scale);
    h = Math.max(MIN_SHAPE_SIDE, old.h * scale);
  }
  const box: Box = {
    x: west ? fixedX - w : fixedX,
    y: north ? fixedY - h : fixedY,
    w,
    h,
  };
  const map = (x: number, y: number): [number, number] => [
    box.x + (old.w ? ((x - old.x) / old.w) * box.w : 0),
    box.y + (old.h ? ((y - old.y) / old.h) * box.h : 0),
  ];
  return linkStructure(
    elements.map((e) => {
      if (e.id === id) return { ...e, ...box };
      if (e.type === "text" && e.in === id) {
        const [cx, cy] = map(e.x + (e.w ?? 0) / 2, e.y + (e.h ?? 0) / 2);
        return { ...e, x: cx - (e.w ?? 0) / 2, y: cy - (e.h ?? 0) / 2 };
      }
      if (e.type !== "arrow") return e;
      let next: Arrow = e;
      if (e.from === id) {
        const [x1, y1] = map(e.x1, e.y1);
        next = { ...next, x1, y1 };
      }
      if (e.to === id) {
        const [x2, y2] = map(e.x2, e.y2);
        next = { ...next, x2, y2 };
      }
      return next;
    }),
  );
}

/** Change les pointes des flèches sélectionnées (issue 990). */
export function setArrowHeads(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
  heads: ArrowHeads,
): SketchElement[] {
  return elements.map((e) => {
    if (e.type !== "arrow" || !ids.has(e.id)) return e;
    const { heads: _old, ...rest } = e;
    return heads === "end" ? rest : { ...rest, heads };
  });
}

export function recolorElements(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
  ink: SketchInk,
): SketchElement[] {
  // Le texte d'une forme et le libellé d'une flèche suivent leur encre.
  const all = new Set(ids);
  for (const e of elements) {
    if (!ids.has(e.id)) continue;
    if (e.type === "arrow" && e.label) all.add(e.label);
  }
  for (const e of elements) {
    if (e.type === "text" && e.in && ids.has(e.in)) all.add(e.id);
  }
  return elements.map((e) => (all.has(e.id) ? { ...e, ink } : e));
}
