// Séance d'édition directe d'un schéma (issue 983) : sélection, gestes et
// historique de la séance. « Défaire » et « Refaire » restent dans la
// séance ; « Terminer » l'enregistre en un seul pas de Ctrl Z dans la note.
import type { LayoutOptions } from "../layout/common";
import {
  addEdits,
  EMPTY_EDITS,
  type EditTarget,
  moveInScene,
  removeFromScene,
  renameInScene,
  type SceneEdits,
  targetKey,
} from "./edit-scene";
import type { DiagramScene } from "./scene";

type Snapshot = { scene: DiagramScene; edits: SceneEdits };

export type EditState = Snapshot & {
  selection: EditTarget[];
  past: Snapshot[];
  future: Snapshot[];
  /** Scène au début d'un glissé en cours ; `null` : aucun glissé. */
  dragFrom: Snapshot | null;
};

export type EditAction =
  | { type: "select"; target: EditTarget | null; add: boolean }
  | { type: "move"; dx: number; dy: number }
  | { type: "drag"; dx: number; dy: number }
  | { type: "drop" }
  | {
      type: "rename";
      target: EditTarget;
      label: string;
      sub?: string;
      options: LayoutOptions;
    }
  | { type: "remove" }
  | { type: "cycle"; back: boolean }
  | { type: "undo" }
  | { type: "redo" };

export function startEditing(
  scene: DiagramScene,
  edits: SceneEdits | undefined,
): EditState {
  return {
    scene,
    edits: edits ?? EMPTY_EDITS,
    selection: [],
    past: [],
    future: [],
    dragFrom: null,
  };
}

export const canUndo = (state: EditState) => state.past.length > 0;
export const canRedo = (state: EditState) => state.future.length > 0;

/** La séance a-t-elle changé le schéma ? */
export const isDirty = (state: EditState) => state.past.length > 0;

function commit(state: EditState, next: Snapshot): EditState {
  if (next.scene === state.scene) return state;
  return {
    ...state,
    ...next,
    past: [...state.past, { scene: state.scene, edits: state.edits }],
    future: [],
  };
}

/** Identifiants de boîtes et de groupes sélectionnés (les liens ne bougent pas seuls). */
function movable(selection: readonly EditTarget[]) {
  return selection.flatMap((t) => (t.kind === "link" ? [] : [t.id]));
}

/** Tous les éléments, dans l'ordre de Tab : boîtes, groupes, liens. */
export function allTargets(scene: DiagramScene): EditTarget[] {
  return [
    ...scene.nodes.map((n) => ({ kind: "node" as const, id: n.id })),
    ...scene.groups.map((g) => ({ kind: "group" as const, id: g.id })),
    ...scene.links.map((l) => ({
      kind: "link" as const,
      from: l.from,
      to: l.to,
    })),
  ];
}

export function sameTarget(a: EditTarget, b: EditTarget) {
  return targetKey(a) === targetKey(b) && a.kind === b.kind;
}

export function editReducer(state: EditState, action: EditAction): EditState {
  switch (action.type) {
    case "select": {
      if (!action.target) return { ...state, selection: [] };
      const target = action.target;
      if (!action.add) return { ...state, selection: [target] };
      const has = state.selection.some((t) => sameTarget(t, target));
      return {
        ...state,
        selection: has
          ? state.selection.filter((t) => !sameTarget(t, target))
          : [...state.selection, target],
      };
    }
    case "move": {
      const scene = moveInScene(
        state.scene,
        movable(state.selection),
        action.dx,
        action.dy,
      );
      return commit(state, { scene, edits: { ...state.edits, moved: true } });
    }
    case "drag": {
      const from = state.dragFrom ?? { scene: state.scene, edits: state.edits };
      const scene = moveInScene(
        from.scene,
        movable(state.selection),
        action.dx,
        action.dy,
      );
      return {
        ...state,
        scene,
        edits: { ...from.edits, moved: true },
        dragFrom: from,
      };
    }
    case "drop": {
      const from = state.dragFrom;
      if (!from) return state;
      const dropped = { ...state, dragFrom: null };
      if (from.scene === state.scene) return dropped;
      return {
        ...dropped,
        past: [...state.past, from],
        future: [],
      };
    }
    case "rename": {
      const scene = renameInScene(
        state.scene,
        action.target,
        { label: action.label, sub: action.sub },
        action.options,
      );
      if (scene === state.scene) return state;
      const edits = addEdits(state.edits, {
        rename: action.target,
        label: action.label.trim(),
        ...(action.sub !== undefined ? { sub: action.sub.trim() } : {}),
      });
      return commit(state, { scene, edits });
    }
    case "remove": {
      if (!state.selection.length) return state;
      const scene = removeFromScene(state.scene, state.selection);
      if (!scene) return state;
      const edits = addEdits(state.edits, { remove: state.selection });
      return { ...commit(state, { scene, edits }), selection: [] };
    }
    case "cycle": {
      const current = state.selection[state.selection.length - 1] ?? null;
      const next = nextInOrder(state.scene, current, action.back);
      return { ...state, selection: next ? [next] : [] };
    }
    case "undo": {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...state,
        ...previous,
        past: state.past.slice(0, -1),
        future: [{ scene: state.scene, edits: state.edits }, ...state.future],
        selection: [],
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        ...next,
        past: [...state.past, { scene: state.scene, edits: state.edits }],
        future: state.future.slice(1),
        selection: [],
      };
    }
  }
}

/** Hauteur de la bande du titre d'un groupe, où on le saisit. */
const GROUP_TITLE = 32;
/** Distance au trait d'un lien pour le saisir. */
const LINK_REACH = 6;

function within(
  [x, y]: [number, number],
  b: { x: number; y: number; w: number; h: number },
  pad = 0,
) {
  return (
    x >= b.x - pad &&
    x <= b.x + b.w + pad &&
    y >= b.y - pad &&
    y <= b.y + b.h + pad
  );
}

function segmentDistance(
  [px, py]: [number, number],
  [ax, ay]: [number, number],
  [bx, by]: [number, number],
) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length))
    : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Élément sous un point de la scène : une boîte, puis le libellé ou le
 * trait d'un lien, puis le titre ou le bord d'un groupe ; `null` : le vide.
 */
export function hitTest(
  scene: DiagramScene,
  point: [number, number],
): EditTarget | null {
  for (const node of [...scene.nodes].reverse()) {
    const box = scene.el[node.id];
    if (box && within(point, box)) return { kind: "node", id: node.id };
  }
  // Tous les libellés avant les traits : un libellé posé sur le trait
  // d'une autre flèche désigne la sienne (QA 0.10.0-9).
  for (const link of scene.links) {
    if (link.label && link.labelAt) {
      const [x, y] = link.labelAt;
      const w = link.label.length * 6.2 + 8;
      if (within(point, { x: x - w / 2, y: y - 9, w, h: 18 })) {
        return { kind: "link", from: link.from, to: link.to };
      }
    }
  }
  for (const link of scene.links) {
    for (let i = 1; i < link.points.length; i++) {
      if (
        segmentDistance(point, link.points[i - 1]!, link.points[i]!) <=
        LINK_REACH
      ) {
        return { kind: "link", from: link.from, to: link.to };
      }
    }
  }
  for (const group of scene.groups) {
    const box = scene.el[group.id];
    if (!box || !within(point, box, 4)) continue;
    const inner = {
      x: box.x + 8,
      y: box.y + GROUP_TITLE,
      w: box.w - 16,
      h: box.h - GROUP_TITLE - 8,
    };
    if (!within(point, inner)) return { kind: "group", id: group.id };
  }
  return null;
}

/** Cadre d'un élément, pour la sélection et la saisie d'un nom. */
export function targetBox(
  scene: DiagramScene,
  target: EditTarget,
): { x: number; y: number; w: number; h: number } | null {
  if (target.kind !== "link") return scene.el[target.id] ?? null;
  const link = scene.links.find(
    (l) => l.from === target.from && l.to === target.to,
  );
  if (!link) return null;
  const xs = link.points.map(([x]) => x);
  const ys = link.points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return {
    x: x - 3,
    y: y - 3,
    w: Math.max(...xs) - x + 6,
    h: Math.max(...ys) - y + 6,
  };
}

/** Écart de hauteur maximal entre deux éléments d'une même rangée (px). */
const ROW_TOLERANCE = 24;

/** Tous les éléments dans l'ordre de lecture : de haut en bas, puis de gauche à droite. */
export function visualOrder(scene: DiagramScene): EditTarget[] {
  // Rangées par proximité (QA 0.10.0-10) : un élément rejoint la rangée en
  // cours si son haut est proche de celui de la boîte qui l'ouvre, à moins
  // de la demi-hauteur du plus petit des deux, plafonnée (QA 0.10.0-11). Un
  // groupe ou un lien n'ouvre pas de rangée pour les autres : un grand
  // groupe ou un long lien avalerait tout ce qu'il couvre.
  const items = allTargets(scene)
    .map((target) => {
      const box = targetBox(scene, target) ?? { x: 0, y: 0, w: 0, h: 0 };
      return { target, box };
    })
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const rows: (typeof items)[] = [];
  let head: (typeof items)[number] | undefined;
  for (const item of items) {
    const tolerance = head
      ? Math.min(head.box.h, item.box.h, 2 * ROW_TOLERANCE) / 2
      : 0;
    if (head && item.box.y - head.box.y < tolerance) {
      rows[rows.length - 1]!.push(item);
      continue;
    }
    rows.push([item]);
    head = item.target.kind === "node" ? item : undefined;
  }
  return rows.flatMap((row) =>
    row.sort((a, b) => a.box.x - b.box.x).map(({ target }) => target),
  );
}

/**
 * Élément suivant (ou précédent) pour Tab ; `null` : on sort de la surface
 * (après le dernier, ou avant le premier).
 */
export function nextInOrder(
  scene: DiagramScene,
  current: EditTarget | null,
  back: boolean,
): EditTarget | null {
  const order = visualOrder(scene);
  if (!order.length) return null;
  if (!current) return back ? order[order.length - 1]! : order[0]!;
  const at = order.findIndex((t) => sameTarget(t, current));
  if (at < 0) return back ? order[order.length - 1]! : order[0]!;
  return order[at + (back ? -1 : 1)] ?? null;
}
