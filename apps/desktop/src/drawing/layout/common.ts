// Socle de la mise en page d'un schéma (spec § 5, lot 5) : passer de la
// couche 1 (ce que décrit le modèle) à la scène que dessine le moteur, avec
// la géométrie calculée par Syntheo. Tout est déterministe : la mesure du
// texte est fournie par l'appelant (canvas à l'écran, mesure fixe en test).
import type { Diagram } from "../describe/diagram-schema";
import { ICON_SPACE, type TextStyle } from "../diagram/paint";
import type {
  DiagramBox,
  DiagramLink,
  DiagramNode,
  DiagramScene,
} from "../diagram/scene";
import { SUB_MAX_LINES, secondLines, wrapLabel } from "../diagram/text";

export { secondLines };

export const DESIGN_WIDTH = 680;
export const MARGIN = 24;
/** Haut du contenu : sous le surtitre seul, ou sous le titre. */
const TOP_PLAIN = 52;
const TOP_TITLED = 88;
/** Place de la légende de provenance en pied. */
const LEGEND_SPACE = 48;
const BOTTOM = 24;

export const NODE_PAD = 18;
const NODE_V_PAD = 16;
export const NODE_MIN_W = 120;
export const NODE_MAX_W = 200;
const NODE_MIN_H = 56;
const NOTE_MIN_H = 44;
export const GROUP_PAD = 16;
export const GROUP_TOP = 44;

export type Measure = (text: string) => number;

export type LayoutOptions = {
  /** Mesure d'un libellé de nœud, à la police du style. */
  measureLabel: Measure;
  /** Mesure d'une sous-ligne (personne ou détail). */
  measureSub: Measure;
  /** Mesure d'un libellé de lien (Geist 12 px). */
  measureLink: Measure;
  text: TextStyle;
  width?: number;
};

export type Box = { x: number; y: number; w: number; h: number };

export function contentTop(diagram: Pick<Diagram, "title">) {
  return diagram.title ? TOP_TITLED : TOP_PLAIN;
}

export function bottomSpace(diagram: Pick<Diagram, "nodes" | "links">) {
  const all = [...diagram.nodes, ...diagram.links].map((i) => i.source);
  const both = all.includes("croquis") && all.includes("ajout");
  return BOTTOM + (both ? LEGEND_SPACE : 0);
}

type LayerNode = Diagram["nodes"][number];

/** Largeur où le texte d'un nœud tient, entre les bornes. */
export function naturalWidth(node: LayerNode, o: LayoutOptions): number {
  const text = Math.max(
    o.measureLabel(node.label),
    ...secondLines(node).map((line) => o.measureSub(line) - 8),
  );
  const w = Math.ceil(text + NODE_PAD * 2 + 8 + (node.icon ? ICON_SPACE : 0));
  // L'icône prend sa place en plus de la largeur maximale du texte.
  return Math.min(
    NODE_MAX_W + (node.icon ? ICON_SPACE : 0),
    Math.max(node.kind === "note" ? 96 : NODE_MIN_W, w),
  );
}

/** Hauteur d'un nœud de largeur `w`, d'après la coupure de ses libellés. */
export function nodeHeight(node: LayerNode, w: number, o: LayoutOptions) {
  const width = w - NODE_PAD * 2 - 8 - (node.icon ? ICON_SPACE : 0);
  const lines = wrapLabel(node.label, width, o.measureLabel).length;
  const subLines = secondLines(node).flatMap((line) =>
    wrapLabel(line, width + 8, o.measureSub, SUB_MAX_LINES),
  ).length;
  const h =
    lines * o.text.labelLine + subLines * o.text.subLine + NODE_V_PAD * 2;
  return Math.ceil(Math.max(node.kind === "note" ? NOTE_MIN_H : NODE_MIN_H, h));
}

/** Graine stable tirée de l'identifiant (FNV-1a). */
export function seedOf(id: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 2_147_483_647;
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * Route orthogonale d'un bord de `a` à un bord de `b` : droite quand les
 * boîtes se font face, sinon à deux coudes au milieu du plus grand écart
 * (ou de l'écart vertical, si `prefer` le demande).
 */
export type RoutePreference = "auto" | "vertical";

export function orthogonalRoute(
  a: Box,
  b: Box,
  prefer: RoutePreference = "auto",
): [number, number][] {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const gapX =
    b.x >= a.x + a.w
      ? b.x - (a.x + a.w)
      : a.x >= b.x + b.w
        ? a.x - (b.x + b.w)
        : -1;
  const gapY =
    b.y >= a.y + a.h
      ? b.y - (a.y + a.h)
      : a.y >= b.y + b.h
        ? a.y - (b.y + b.h)
        : -1;

  let points: [number, number][];
  // Gabarits en rangées : d'une rangée à l'autre, toujours par le haut et
  // le bas des boîtes, pour ne pas traverser une rangée.
  if (gapY >= 0 && (gapX < 0 || gapY >= gapX || prefer === "vertical")) {
    const down = bcy > acy;
    const y1 = down ? a.y + a.h : a.y;
    const y2 = down ? b.y : b.y + b.h;
    const lo = Math.max(a.x, b.x);
    const hi = Math.min(a.x + a.w, b.x + b.w);
    if (hi - lo >= 24) {
      const x = (lo + hi) / 2;
      points = [
        [x, y1],
        [x, y2],
      ];
    } else {
      const mid = (y1 + y2) / 2;
      points = [
        [acx, y1],
        [acx, mid],
        [bcx, mid],
        [bcx, y2],
      ];
    }
  } else if (gapX >= 0) {
    const right = bcx > acx;
    const x1 = right ? a.x + a.w : a.x;
    const x2 = right ? b.x : b.x + b.w;
    const lo = Math.max(a.y, b.y);
    const hi = Math.min(a.y + a.h, b.y + b.h);
    if (hi - lo >= 16) {
      const y = (lo + hi) / 2;
      points = [
        [x1, y],
        [x2, y],
      ];
    } else {
      const mid = (x1 + x2) / 2;
      points = [
        [x1, acy],
        [mid, acy],
        [mid, bcy],
        [x2, bcy],
      ];
    }
  } else {
    // Boîtes qui se recouvrent (un nœud et son groupe) : bord à bord.
    points = [
      [acx, a.y + a.h],
      [bcx, b.y + b.h],
    ];
  }
  return points.map(([x, y]) => [round(x), round(y)]);
}

/** Un segment de la route traverse-t-il l'intérieur de la boîte ? */
export function routeCrosses(points: [number, number][], r: Box): boolean {
  const e = 1;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    if (
      Math.min(x1, x2) < r.x + r.w - e &&
      Math.max(x1, x2) > r.x + e &&
      Math.min(y1, y2) < r.y + r.h - e &&
      Math.max(y1, y2) > r.y + e
    ) {
      return true;
    }
  }
  return false;
}

function zRoutes(a: Box, b: Box): [number, number][][] {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const routes: [number, number][][] = [];
  if (b.y >= a.y + a.h || a.y >= b.y + b.h) {
    const down = bcy > acy;
    const y1 = down ? a.y + a.h : a.y;
    const y2 = down ? b.y : b.y + b.h;
    // Coude juste après la source, juste avant la cible.
    for (const t of [0.15, 0.85]) {
      const m = y1 + (y2 - y1) * t;
      routes.push([
        [acx, y1],
        [acx, m],
        [bcx, m],
        [bcx, y2],
      ]);
    }
    // En L : sortie par le côté, entrée par le haut ou le bas.
    if (bcx > a.x + a.w || bcx < a.x) {
      const x1 = bcx > acx ? a.x + a.w : a.x;
      routes.push([
        [x1, acy],
        [bcx, acy],
        [bcx, y2],
      ]);
    }
  }
  if (b.x >= a.x + a.w || a.x >= b.x + b.w) {
    const right = bcx > acx;
    const x1 = right ? a.x + a.w : a.x;
    const x2 = right ? b.x : b.x + b.w;
    for (const t of [0.15, 0.85]) {
      const m = x1 + (x2 - x1) * t;
      routes.push([
        [x1, acy],
        [m, acy],
        [m, bcy],
        [x2, bcy],
      ]);
    }
    if (bcy > a.y + a.h || bcy < a.y) {
      const y1 = bcy > acy ? a.y + a.h : a.y;
      routes.push([
        [acx, y1],
        [acx, bcy],
        [x2, bcy],
      ]);
    }
  }
  return routes.map((r) => r.map(([x, y]) => [round(x), round(y)]));
}

const CHANNEL_GAP = 14;

/**
 * Détours par un couloir vertical (ou horizontal) le long d'un obstacle :
 * sortie par le côté de la source, couloir, entrée par le côté de la cible.
 */
function channelRoutes(
  a: Box,
  b: Box,
  obstacles: Box[],
  /** Sorties au quart des boîtes au lieu du milieu. */
  quarters = false,
): [number, number][][] {
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const routes: [number, number][][] = [];
  const all = [a, b, ...obstacles];
  const xs = all.flatMap((o) => [o.x - CHANNEL_GAP, o.x + o.w + CHANNEL_GAP]);
  const ys = all.flatMap((o) => [o.y - CHANNEL_GAP, o.y + o.h + CHANNEL_GAP]);
  for (const cx of xs) {
    const outA = cx <= a.x || cx >= a.x + a.w;
    const outB = cx <= b.x || cx >= b.x + b.w;
    if (!outA || !outB) continue;
    const sx = cx < acx ? a.x : a.x + a.w;
    const ex = cx < bcx ? b.x : b.x + b.w;
    for (const sy of quarters ? [a.y + a.h / 4, a.y + (a.h * 3) / 4] : [acy]) {
      for (const ey of quarters
        ? [b.y + b.h / 4, b.y + (b.h * 3) / 4]
        : [bcy]) {
        routes.push([
          [sx, sy],
          [cx, sy],
          [cx, ey],
          [ex, ey],
        ]);
      }
    }
  }
  for (const cy of ys) {
    const outA = cy <= a.y || cy >= a.y + a.h;
    const outB = cy <= b.y || cy >= b.y + b.h;
    if (!outA || !outB) continue;
    const sy = cy < acy ? a.y : a.y + a.h;
    const ey = cy < bcy ? b.y : b.y + b.h;
    for (const sx of quarters ? [a.x + a.w / 4, a.x + (a.w * 3) / 4] : [acx]) {
      for (const ex of quarters
        ? [b.x + b.w / 4, b.x + (b.w * 3) / 4]
        : [bcx]) {
        routes.push([
          [sx, sy],
          [sx, cy],
          [ex, cy],
          [ex, ey],
        ]);
      }
    }
  }
  return routes.map((r) => r.map(([x, y]) => [round(x), round(y)]));
}

function routeLength(points: [number, number][]) {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length +=
      Math.abs(points[i]![0] - points[i - 1]![0]) +
      Math.abs(points[i]![1] - points[i - 1]![1]);
  }
  return length;
}

/**
 * Route orthogonale qui évite les autres boîtes : la route par défaut si
 * elle est libre, sinon la première route en Z ou en L libre, sinon le plus
 * court détour libre par un couloir, sinon la route par défaut.
 */
export function routeAvoiding(
  a: Box,
  b: Box,
  obstacles: Box[],
  prefer: RoutePreference = "auto",
  cost: (route: [number, number][]) => number = () => 0,
): [number, number][] {
  const first = orthogonalRoute(a, b, prefer);
  const free = (route: [number, number][]) =>
    !obstacles.some((o) => routeCrosses(route, o));
  if (free(first) && cost(first) === 0) return first;
  const simple = zRoutes(a, b).find((r) => free(r) && cost(r) === 0);
  if (simple) return simple;
  // Parmi les routes libres, la moins chère : longueur, plus le coût donné
  // par l'appelant (croisements, libellé posé sur un nœud).
  const scored = (routes: [number, number][][]) =>
    routes.filter(free).map((route) => {
      const extra = cost(route);
      return { route, extra, score: routeLength(route) + extra };
    });
  const pick = (candidates: ReturnType<typeof scored>) => {
    let best = candidates[0];
    for (const c of candidates) if (best && c.score < best.score) best = c;
    return best;
  };
  let best = pick(
    scored([first, ...zRoutes(a, b), ...channelRoutes(a, b, obstacles)]),
  );
  // QA 0.10.0-17 (D-C1) : sans route sans défaut, on essaie aussi de sortir
  // et d'entrer au quart des boîtes, à côté d'un lien qui part du milieu.
  // Retenue seulement si elle a moins de défauts, pas parce que plus courte.
  if (!best || best.extra > 0) {
    const quarter = pick(scored(channelRoutes(a, b, obstacles, true)));
    if (quarter && (!best || quarter.extra < best.extra)) best = quarter;
  }
  return best?.route ?? first;
}

/** Nombre de croisements entre deux routes orthogonales. */
export function routeCrossings(
  p: [number, number][],
  q: [number, number][],
): number {
  let count = 0;
  for (let i = 1; i < p.length; i++) {
    for (let j = 1; j < q.length; j++) {
      const [ax1, ay1] = p[i - 1]!;
      const [ax2, ay2] = p[i]!;
      const [bx1, by1] = q[j - 1]!;
      const [bx2, by2] = q[j]!;
      const aV = ax1 === ax2;
      const bV = bx1 === bx2;
      if (aV === bV) continue;
      const [vx, vy1, vy2, hy, hx1, hx2] = aV
        ? [ax1, ay1, ay2, by1, bx1, bx2]
        : [bx1, by1, by2, ay1, ax1, ax2];
      if (
        vx > Math.min(hx1, hx2) &&
        vx < Math.max(hx1, hx2) &&
        hy > Math.min(vy1, vy2) &&
        hy < Math.max(vy1, vy2)
      ) {
        count++;
      }
    }
  }
  return count;
}

/** Point du libellé : milieu du plus long segment, au-dessus s'il est horizontal. */
export function labelPoint(
  points: [number, number][],
  labelWidth = 0,
): [number, number] {
  let best = 0;
  let at: [number, number] = points[0] ?? [0, 0];
  let horizontal = true;
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    const length = Math.hypot(x2 - x1, y2 - y1);
    if (length > best) {
      best = length;
      at = [(x1 + x2) / 2, (y1 + y2) / 2];
      horizontal = y1 === y2;
    }
  }
  return horizontal
    ? [round(at[0]), round(at[1] - 10)]
    : // Segment vertical : le libellé à droite du trait, sans le couvrir.
      [round(at[0] + 6 + labelWidth / 2), round(at[1])];
}

/** Nœuds de la scène, depuis la couche 1. */
export function sceneNodes(diagram: Diagram): DiagramNode[] {
  return diagram.nodes.map((n) => ({
    id: n.id,
    label: n.label,
    ...(n.sub ? { sub: n.sub } : {}),
    ...(n.person ? { person: n.person } : {}),
    ...(n.group ? { group: n.group } : {}),
    ...(n.icon ? { icon: n.icon } : {}),
    kind: n.kind ?? "box",
    weight: n.weight ?? "normal",
    origin: n.source,
  }));
}

/** Un groupe vient du croquis si l'un de ses membres en vient. */
export function sceneGroups(diagram: Diagram): DiagramScene["groups"] {
  return diagram.groups.map((g) => {
    const members = diagram.nodes.filter((n) => n.group === g.id);
    const croquis =
      members.length === 0 || members.some((n) => n.source === "croquis");
    return { id: g.id, label: g.label, origin: croquis ? "croquis" : "ajout" };
  });
}

/** Tons de catégorie : un par groupe, partagé par ses membres. */
export function toneOf(diagram: Diagram) {
  const tones = new Map<string, number>();
  diagram.groups.forEach((g, i) => tones.set(g.id, i % 5));
  return (id: string): number | undefined => {
    if (tones.has(id)) return tones.get(id);
    const group = diagram.nodes.find((n) => n.id === id)?.group;
    return group === undefined ? undefined : tones.get(group);
  };
}

export function sceneBox(
  id: string,
  box: Box,
  tone: number | undefined,
): DiagramBox {
  return {
    x: round(box.x),
    y: round(box.y),
    w: round(box.w),
    h: round(box.h),
    ...(tone === undefined ? {} : { tone }),
    seed: seedOf(id),
  };
}

export function sceneLink(
  link: Diagram["links"][number],
  points: [number, number][],
  labelAt?: [number, number],
  labelWidth = 0,
): DiagramLink {
  return {
    from: link.from,
    to: link.to,
    ...(link.label ? { label: link.label } : {}),
    stroke: link.stroke ?? "plein",
    ...(link.heads && link.heads !== "end" ? { heads: link.heads } : {}),
    origin: link.source,
    points: points.slice(0, 32),
    ...(link.label
      ? { labelAt: labelAt ?? labelPoint(points, labelWidth) }
      : {}),
  };
}

/** Boîte englobante de boîtes, avec la place du titre de groupe. */
export function groupBox(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)) - GROUP_PAD;
  const y = Math.min(...boxes.map((b) => b.y)) - GROUP_TOP;
  const r = Math.max(...boxes.map((b) => b.x + b.w)) + GROUP_PAD;
  const bottom = Math.max(...boxes.map((b) => b.y + b.h)) + GROUP_PAD;
  return { x, y, w: r - x, h: bottom - y };
}
