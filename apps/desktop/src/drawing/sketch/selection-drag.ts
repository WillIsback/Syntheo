// Gestes de l'outil Sélection (spec Dessin § 11.2), sans DOM : au
// pointerdown, poignée, élément ou rectangle de sélection ; pendant le geste,
// l'aperçu (ce qui sort de la couche fixe et ce qui est dessiné à sa place) ;
// au pointerup, le croquis à pousser dans l'historique (une seule étape).
import type { SketchElement } from "./scene";
import {
  type Box,
  boundsOf,
  carriedBy,
  type Corner,
  hitHandle,
  moveElements,
  pickElement,
  type Point,
  resizeShape,
  selectInBox,
} from "./selection";

export type SelectDrag =
  | { kind: "move"; start: Point; ids: ReadonlySet<string> }
  | { kind: "resize"; id: string; corner: Corner }
  | { kind: "marquee"; start: Point; additive: boolean };

/** Sous ce déplacement (px), un clic ne déplace rien. */
const CLICK_SLOP = 1;

function singleShape(
  elements: readonly SketchElement[],
  selected: ReadonlySet<string>,
) {
  if (selected.size !== 1) return undefined;
  const [id] = selected;
  const element = elements.find((e) => e.id === id);
  return element && (element.type === "rect" || element.type === "ellipse")
    ? element
    : undefined;
}

export function beginSelectDrag(
  elements: readonly SketchElement[],
  selected: ReadonlySet<string>,
  p: Point,
  shift: boolean,
): { selected: Set<string>; drag: SelectDrag | null } {
  // La poignée passe avant Maj + clic : Maj sur une poignée garde les
  // proportions (QA de l'alpha 0.10.0-3).
  const shape = singleShape(elements, selected);
  if (shape) {
    const corner = hitHandle(boundsOf(shape), p);
    if (corner) {
      return {
        selected: new Set(selected),
        drag: { kind: "resize", id: shape.id, corner },
      };
    }
  }
  const picked = pickElement(elements, p);
  if (shift) {
    const next = new Set(selected);
    if (!picked) {
      return {
        selected: next,
        drag: { kind: "marquee", start: p, additive: true },
      };
    }
    if (next.has(picked.id)) next.delete(picked.id);
    else next.add(picked.id);
    return { selected: next, drag: null };
  }
  if (!picked) {
    return {
      selected: new Set(),
      drag: { kind: "marquee", start: p, additive: false },
    };
  }
  const next = selected.has(picked.id)
    ? new Set(selected)
    : new Set([picked.id]);
  return { selected: next, drag: { kind: "move", start: p, ids: next } };
}

/** Éléments qui bougent avec `ids`, flèches accrochées comprises. */
function moving(
  elements: readonly SketchElement[],
  ids: ReadonlySet<string>,
): Set<string> {
  const group = carriedBy(elements, ids);
  for (const e of elements) {
    if (e.type !== "arrow") continue;
    if ((e.from && group.has(e.from)) || (e.to && group.has(e.to)))
      group.add(e.id);
  }
  return group;
}

function marqueeBox(start: Point, p: Point): Box {
  return {
    x: Math.min(start.x, p.x),
    y: Math.min(start.y, p.y),
    w: Math.abs(p.x - start.x),
    h: Math.abs(p.y - start.y),
  };
}

function apply(
  elements: readonly SketchElement[],
  drag: SelectDrag,
  p: Point,
  shift: boolean,
): SketchElement[] | null {
  if (drag.kind === "move") {
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    if (Math.abs(dx) < CLICK_SLOP && Math.abs(dy) < CLICK_SLOP) return null;
    return moveElements(elements, drag.ids, dx, dy);
  }
  if (drag.kind === "resize") {
    return resizeShape(elements, drag.id, drag.corner, p, shift);
  }
  return null;
}

export function previewSelectDrag(
  elements: readonly SketchElement[],
  drag: SelectDrag,
  p: Point,
  shift: boolean,
): { hidden: Set<string>; extra: SketchElement[]; marquee?: Box } {
  if (drag.kind === "marquee") {
    return { hidden: new Set(), extra: [], marquee: marqueeBox(drag.start, p) };
  }
  const next = apply(elements, drag, p, shift);
  if (!next) return { hidden: new Set(), extra: [] };
  const hidden = moving(
    elements,
    drag.kind === "move" ? drag.ids : new Set([drag.id]),
  );
  return { hidden, extra: next.filter((e) => hidden.has(e.id)) };
}

export function endSelectDrag(
  elements: readonly SketchElement[],
  drag: SelectDrag,
  p: Point,
  shift: boolean,
  selected: ReadonlySet<string>,
): { elements?: SketchElement[]; selected: Set<string> } {
  if (drag.kind === "marquee") {
    const inBox = selectInBox(elements, marqueeBox(drag.start, p));
    return {
      selected: drag.additive ? new Set([...selected, ...inBox]) : inBox,
    };
  }
  const next = apply(elements, drag, p, shift);
  return next
    ? { elements: next, selected: new Set(selected) }
    : { selected: new Set(selected) };
}
