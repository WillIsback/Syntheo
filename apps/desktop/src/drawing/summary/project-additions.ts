// Point 3 de la QA 0.10.0-5, option A « Dans le croquis » (décision de
// William) : à « Modifier le croquis », les boîtes que le modèle a ajoutées
// au schéma sont reportées dans le croquis, marquées `origin: "ajout"` (en
// pointillé). L'utilisateur les déplace, les réécrit ou les supprime comme
// le reste ; relues par le squelette, elles restent des ajouts, et une boîte
// supprimée est retenue dans `declined` pour ne pas revenir.
import { buildSkeleton } from "../describe/skeleton";
import {
  MAX_SKETCH_SIDE,
  type SketchElement,
  type SketchInk,
  type SketchScene,
} from "../sketch/scene";

type Box = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

/** Ce que la projection lit du schéma : ses boîtes et ses liens. */
export type DiagramAdditions = {
  nodes: readonly { id: string; label: string; origin: "croquis" | "ajout" }[];
  links: readonly {
    from: string;
    to: string;
    label?: string;
    origin: "croquis" | "ajout";
  }[];
};

export type Projection = {
  scene: SketchScene;
  /** Boîte reportée (identifiant dans le croquis) et son libellé. */
  projected: Record<string, string>;
};

const BOX_H = 44;
const GAP = 36;
const MARGIN = 8;
const CHAR_W = 8;
const MAX_DECLINED = 50;

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w + MARGIN &&
  b.x < a.x + a.w + MARGIN &&
  a.y < b.y + b.h + MARGIN &&
  b.y < a.y + a.h + MARGIN;

const centerOf = (b: Box): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Point du bord de `box` sur la droite qui va de son centre vers `toward`. */
function edgeToward(box: Box, toward: Point): Point {
  const c = centerOf(box);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const scale = Math.min(
    dx ? box.w / 2 / Math.abs(dx) : Number.POSITIVE_INFINITY,
    dy ? box.h / 2 / Math.abs(dy) : Number.POSITIVE_INFINITY,
  );
  return { x: c.x + dx * scale, y: c.y + dy * scale };
}

function boundsOf(element: SketchElement): Box | null {
  switch (element.type) {
    case "rect":
    case "ellipse":
      return element;
    case "text":
      return {
        x: element.x,
        y: element.y,
        w: element.w ?? element.text.length * CHAR_W,
        h: element.h ?? 20,
      };
    default:
      return null;
  }
}

export function projectAdditions(
  sketch: SketchScene,
  diagram: DiagramAdditions,
): Projection {
  const skeleton = buildSkeleton(sketch);
  const elementOf = new Map(Object.entries(skeleton?.drawn ?? {}));
  // QA 0.10.0-6 : un ajout déjà dans le croquis (reporté à une ouverture
  // précédente, réécrit ou non) y est lu comme une boîte ; il n'est pas
  // reporté de nouveau.
  const additions = diagram.nodes.filter(
    (n) => n.origin === "ajout" && !elementOf.has(n.id),
  );
  if (!additions.length) return { scene: sketch, projected: {} };
  const down = skeleton?.direction === "bas";
  const elements = [...sketch.elements];
  const ids = new Set(elements.map((e) => e.id));
  let counter = 0;
  const newId = () => {
    let id: string;
    do id = `ajout${++counter}`;
    while (ids.has(id));
    ids.add(id);
    return id;
  };
  const byId = (id: string | undefined) =>
    id ? elements.find((e) => e.id === id) : undefined;
  const occupied = elements.map(boundsOf).filter((b): b is Box => b !== null);
  const width = sketch.width;
  let height = sketch.height;

  // Première place libre à partir de `wanted`, dans la largeur du croquis.
  const freeSpot = (wanted: Point, w: number, h: number): Box => {
    const clampX = (x: number) =>
      Math.max(MARGIN, Math.min(width - w - MARGIN, x));
    let box = { x: clampX(wanted.x), y: Math.max(MARGIN, wanted.y), w, h };
    for (let tries = 0; tries < 40; tries++) {
      if (!occupied.some((o) => overlaps(box, o))) break;
      const step = down
        ? { x: box.x + w + GAP, y: box.y }
        : { x: box.x, y: box.y + h + GAP };
      if (step.x + w + MARGIN > width) {
        box = { ...box, x: clampX(wanted.x), y: box.y + h + GAP };
      } else {
        box = { ...box, ...step };
      }
    }
    return box;
  };

  const projected: Record<string, string> = {};
  const usedArrows = new Set<string>();
  for (const node of additions) {
    const incoming = diagram.links.find(
      (l) => l.to === node.id && elementOf.has(l.from),
    );
    const source = byId(incoming && elementOf.get(incoming.from));
    const sourceBox = source ? boundsOf(source) : null;
    const ink: SketchInk = source?.ink ?? "green";
    const w = Math.min(
      240,
      Math.max(90, Math.round(node.label.length * CHAR_W + 24)),
    );
    const h = BOX_H;

    // Une flèche dessinée vers rien depuis la source reçoit la boîte.
    const open = elements.find(
      (e): e is Extract<SketchElement, { type: "arrow" }> =>
        e.type === "arrow" &&
        !!source &&
        e.from === source.id &&
        !e.to &&
        !usedArrows.has(e.id),
    );
    let wanted: Point;
    if (open) {
      const dx = open.x2 - open.x1;
      const dy = open.y2 - open.y1;
      const len = Math.hypot(dx, dy) || 1;
      wanted = {
        x: open.x2 + (dx / len) * (w / 2 + 4) - w / 2,
        y: open.y2 + (dy / len) * (h / 2 + 4) - h / 2,
      };
    } else if (sourceBox) {
      wanted = down
        ? { x: sourceBox.x, y: sourceBox.y + sourceBox.h + GAP }
        : { x: sourceBox.x + sourceBox.w + GAP, y: sourceBox.y };
    } else {
      const bottom = Math.max(MARGIN, ...occupied.map((o) => o.y + o.h));
      wanted = { x: MARGIN, y: bottom + GAP / 2 };
    }
    const box = freeSpot(wanted, w, h);
    occupied.push(box);
    height = Math.max(height, box.y + h + MARGIN * 2);

    const rectId = newId();
    elements.push({ id: rectId, type: "rect", ink, origin: "ajout", ...box });
    elements.push({
      id: newId(),
      type: "text",
      ink,
      origin: "ajout",
      x: box.x + 10,
      y: box.y + (h - 20) / 2,
      text: node.label,
      in: rectId,
    });
    projected[rectId] = node.label;
    elementOf.set(node.id, rectId);

    if (open) {
      usedArrows.add(open.id);
      const index = elements.indexOf(open);
      elements[index] = { ...open, to: rectId };
    } else if (source && sourceBox) {
      const from = edgeToward(sourceBox, centerOf(box));
      const to = edgeToward(box, centerOf(sourceBox));
      const arrowId = newId();
      let labelId: string | undefined;
      const label = incoming?.label?.trim();
      if (label) {
        labelId = newId();
        elements.push({
          id: labelId,
          type: "text",
          ink,
          origin: "ajout",
          x: (from.x + to.x) / 2,
          y: (from.y + to.y) / 2 - 14,
          text: label,
        });
      }
      elements.push({
        id: arrowId,
        type: "arrow",
        ink,
        origin: "ajout",
        x1: from.x,
        y1: from.y,
        x2: to.x,
        y2: to.y,
        from: source.id,
        to: rectId,
        ...(labelId ? { label: labelId } : {}),
      });
    }
  }

  return {
    scene: {
      ...sketch,
      height: Math.min(MAX_SKETCH_SIDE, Math.ceil(height)),
      elements,
    },
    projected,
  };
}

/**
 * Croquis modifié, avec les boîtes reportées que l'utilisateur a supprimées
 * retenues dans `declined` (et celles déjà retenues).
 */
export function withDeclined(
  edited: SketchScene,
  original: SketchScene,
  projected: Record<string, string>,
): SketchScene {
  if (!Object.keys(projected).length && !original.declined?.length) {
    return edited;
  }
  const kept = new Set(edited.elements.map((e) => e.id));
  const removed = Object.entries(projected)
    .filter(([id]) => !kept.has(id))
    .map(([, label]) => label);
  const declined = [...new Set([...(original.declined ?? []), ...removed])];
  if (!declined.length) return edited;
  return { ...edited, declined: declined.slice(-MAX_DECLINED) };
}
