// Squelette du schéma construit par le code depuis le croquis (spec § 12.1,
// issue 971) : une boîte par forme dessinée, un groupe par cadre, un lien par
// flèche accrochée, une note par question écrite, le titre écrit en haut. Le
// sens de lecture vient de la géométrie, le type est proposé (le modèle le
// confirme). Tout y est dessiné : le modèle ne fait que compléter
// (`completion.ts`), et le squelette seul est déjà un schéma utilisable.
import type { SketchElement, SketchScene, SketchShape } from "../sketch/scene";
import { distanceToShape, SNAP_DISTANCE } from "../sketch/structure";
import type { Diagram, DiagramType } from "./diagram-schema";
import { slug } from "./repair";
import { clean, contains, isShape } from "./sketch-text";

type Text = Extract<SketchElement, { type: "text" }>;
type Point = { x: number; y: number };
type Node = Diagram["nodes"][number];
type Link = Diagram["links"][number];

/** Distance d'un bout de flèche libre au texte libre qu'il désigne. */
const FREE_END_DISTANCE = 80;
/** Distance sous laquelle un bout non accroché vise la forme la plus proche. */
const AIM_DISTANCE = 40;
const CHAR_WIDTH = 8;
const LINE_HEIGHT = 20;
/** Marge sous laquelle un texte de cadre compte encore pour son titre. */
const HEADING_TOLERANCE = 6;

export type SkeletonNode = Node & { at: string };

export type Skeleton = {
  type: DiagramType;
  direction: Diagram["direction"];
  title: string;
  groups: Diagram["groups"];
  nodes: SkeletonNode[];
  links: Link[];
  /** Flèches dessinées depuis une boîte vers rien. */
  open: { from: string; label?: string }[];
  /** Textes libres que le code ne sait pas classer. */
  loose: { id: string; text: string; near?: string }[];
  /** Boîtes où un ajout peut terminer le schéma (§ 12.2). */
  ends: string[];
  /** Textes écrits sur le croquis, pour juger une correction. */
  written: string[];
  /** Ajouts du modèle supprimés du croquis : à ne pas proposer de nouveau. */
  declined: string[];
  /** Élément du croquis de chaque boîte (pour y reporter les ajouts). */
  drawn: Record<string, string>;
};

function textBox(t: Text) {
  const lines = t.text.split("\n");
  const w = t.w ?? Math.max(...lines.map((l) => l.length)) * CHAR_WIDTH;
  const h = t.h ?? lines.length * LINE_HEIGHT;
  return { x: t.x, y: t.y, w, h };
}

/** Aire commune de deux rectangles. */
function overlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function center(box: { x: number; y: number; w: number; h: number }): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function distanceToBox(
  p: Point,
  box: { x: number; y: number; w: number; h: number },
) {
  const dx = Math.max(box.x - p.x, 0, p.x - (box.x + box.w));
  const dy = Math.max(box.y - p.y, 0, p.y - (box.y + box.h));
  return Math.hypot(dx, dy);
}

/** Texte libre le plus proche d'un point, s'il est assez près. */
function textNear(p: Point, texts: Text[]): Text | undefined {
  let best: { text: Text; d: number } | undefined;
  for (const t of texts) {
    const d = distanceToBox(p, textBox(t));
    if (d <= FREE_END_DISTANCE && (!best || d < best.d)) best = { text: t, d };
  }
  return best?.text;
}

function isQuestion(text: string): boolean {
  return /[?!]\s*$/.test(text);
}

/** Place dans le croquis, en tiers : « top left », « middle center »… */
function placeIn(
  p: Point,
  extent: { x: number; y: number; w: number; h: number },
) {
  const third = (v: number, from: number, size: number) =>
    size <= 0
      ? 1
      : Math.min(2, Math.max(0, Math.floor(((v - from) / size) * 3)));
  const row = ["top", "middle", "bottom"][third(p.y, extent.y, extent.h)];
  const col = ["left", "center", "right"][third(p.x, extent.x, extent.w)];
  return `${row} ${col}`;
}

function unique(base: string, taken: Set<string>, fallback: string): string {
  const root = base || fallback;
  let id = root;
  for (let n = 2; taken.has(id); n++) id = `${root}-${n}`;
  taken.add(id);
  return id;
}

/** Processus : une chaîne ; organigramme : un arbre ; sinon flux. */
function guessType(ids: string[], links: Link[]): DiagramType {
  if (links.length < 2) return "flux";
  const inn = new Map<string, number>();
  const out = new Map<string, number>();
  for (const l of links) {
    out.set(l.from, (out.get(l.from) ?? 0) + 1);
    inn.set(l.to, (inn.get(l.to) ?? 0) + 1);
  }
  const linked = ids.filter((id) => inn.has(id) || out.has(id));
  const roots = linked.filter((id) => !inn.has(id));
  const chain =
    roots.length === 1 &&
    linked.every((id) => (inn.get(id) ?? 0) <= 1 && (out.get(id) ?? 0) <= 1);
  if (chain) return "processus";
  const tree =
    roots.length === 1 &&
    linked.every((id) => (inn.get(id) ?? 0) <= 1) &&
    [...out.values()].some((n) => n >= 2);
  return tree ? "organigramme" : "flux";
}

export function buildSkeleton(scene: SketchScene): Skeleton | null {
  const elements = scene.elements;
  const shapes = elements.filter(isShape);
  const texts = elements.filter((e): e is Text => e.type === "text");
  const arrows = elements.filter(
    (e): e is Extract<SketchElement, { type: "arrow" }> => e.type === "arrow",
  );
  const arrowLabels = new Set(
    arrows.flatMap((a) => (a.label ? [a.label] : [])),
  );
  const shapeIds = new Set(shapes.map((s) => s.id));
  const frames = shapes.filter((s) => shapes.some((o) => contains(s, o)));
  const leaves = shapes.filter((s) => !frames.includes(s));
  const frameIds = new Set(frames.map((f) => f.id));

  // Retour de William (alpha 0.10.0-4) : un petit cercle ou une boîte vide
  // devant un nom qui en déborde (le centre du texte tombe dehors, dans le
  // cadre ou à l'air libre) : ce nom est son libellé.
  const adopted = new Map<string, Text>();
  const adoptedTexts = new Set<Text>();
  const loneText = (t: Text) =>
    clean(t.text) &&
    !arrowLabels.has(t.id) &&
    (!t.in || !shapeIds.has(t.in) || frameIds.has(t.in));
  for (const leaf of leaves) {
    if (texts.some((t) => t.in === leaf.id && clean(t.text))) continue;
    let best: { text: Text; score: number } | undefined;
    for (const t of texts) {
      if (!loneText(t) || adoptedTexts.has(t)) continue;
      const score = overlap(textBox(t), leaf);
      if (score > 0 && (!best || score > best.score)) best = { text: t, score };
    }
    if (best) {
      adopted.set(leaf.id, best.text);
      adoptedTexts.add(best.text);
    }
  }
  const linesOf = (shape: SketchShape) =>
    texts
      .filter(
        (t) =>
          (t.in === shape.id && !adoptedTexts.has(t)) ||
          adopted.get(shape.id) === t,
      )
      .filter((t) => clean(t.text))
      .sort((a, b) => a.y - b.y || a.x - b.x)
      .map((t) => clean(t.text));

  const free = texts.filter(
    (t) =>
      clean(t.text) &&
      !arrowLabels.has(t.id) &&
      !adoptedTexts.has(t) &&
      !(t.in && shapeIds.has(t.in)),
  );

  // Textes libres désignés par un bout de flèche : des boîtes au stylet.
  const freeEnd = (p: Point, attached?: string) =>
    attached && shapeIds.has(attached) ? undefined : textNear(p, free);
  const designated = new Set<Text>();
  for (const a of arrows) {
    const from = freeEnd({ x: a.x1, y: a.y1 }, a.from);
    const to = freeEnd({ x: a.x2, y: a.y2 }, a.to);
    if (from) designated.add(from);
    if (to) designated.add(to);
  }

  const extentOf = () => {
    const boxes = [...shapes, ...[...designated].map(textBox)];
    if (!boxes.length) return { x: 0, y: 0, w: scene.width, h: scene.height };
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const r = Math.max(...boxes.map((b) => b.x + b.w));
    const bottom = Math.max(...boxes.map((b) => b.y + b.h));
    return { x, y, w: r - x, h: bottom - y };
  };
  const extent = extentOf();

  const taken = new Set<string>();
  const idOf = new Map<string, string>();
  const centers = new Map<string, Point>();

  // Cadres : groupes (le plus petit cadre qui contient une boîte la range).
  const frameOf = (shape: { x: number; y: number; w: number; h: number }) => {
    let best: SketchShape | undefined;
    for (const frame of frames) {
      if (frame === shape) continue;
      const inside =
        shape.x >= frame.x &&
        shape.y >= frame.y &&
        shape.x + shape.w <= frame.x + frame.w &&
        shape.y + shape.h <= frame.y + frame.h;
      if (inside && (!best || frame.w * frame.h < best.w * best.h))
        best = frame;
    }
    return best;
  };
  // Le nom d'un cadre : ses textes au-dessus de son contenu ; un autre texte
  // du cadre va au modèle. Deux titres côte à côte (face-à-face) font deux
  // groupes, chacun avec sa colonne.
  const groups: Diagram["groups"] = [];
  const columns = new Map<string, { x: number; id: string }[]>();
  const frameLoose: Text[] = [];
  for (const frame of frames) {
    const own = texts
      .filter((t) => t.in === frame.id && clean(t.text) && !adoptedTexts.has(t))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const members = shapes.filter((s) => frameOf(s) === frame);
    const contentTop = members.length
      ? Math.min(...members.map((m) => m.y))
      : Number.POSITIVE_INFINITY;
    const headings = own.filter(
      (t) => textBox(t).y + textBox(t).h <= contentTop + HEADING_TOLERANCE,
    );
    frameLoose.push(...own.filter((t) => !headings.includes(t)));
    const sideBySide =
      headings.length >= 2 &&
      headings.every((a, i) =>
        headings.every(
          (b, j) =>
            i === j ||
            textBox(a).x + textBox(a).w <= textBox(b).x ||
            textBox(b).x + textBox(b).w <= textBox(a).x,
        ),
      );
    if (sideBySide) {
      const heads = [...headings].sort((a, b) => a.x - b.x);
      columns.set(
        frame.id,
        heads.map((t) => {
          const label = clean(t.text);
          const id = unique(slug(label), taken, `g${groups.length + 1}`);
          centers.set(id, center(textBox(t)));
          groups.push({ id, label });
          return { x: center(textBox(t)).x, id };
        }),
      );
      continue;
    }
    const label = headings.map((t) => clean(t.text)).join(" ");
    const id = unique(slug(label), taken, `g${groups.length + 1}`);
    idOf.set(frame.id, id);
    centers.set(id, center(frame));
    groups.push({ id, label });
  }
  const groupOf = (shape: { x: number; y: number; w: number; h: number }) => {
    const frame = frameOf(shape);
    if (!frame) return undefined;
    const split = columns.get(frame.id);
    if (!split) return idOf.get(frame.id);
    const x = center(shape).x;
    return split.reduce((a, b) =>
      Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a,
    ).id;
  };

  const nodes: SkeletonNode[] = [];
  const drawn: Record<string, string> = {};
  for (const shape of leaves) {
    const [label = "", ...rest] = linesOf(shape);
    const id = unique(slug(label), taken, `n${nodes.length + 1}`);
    idOf.set(shape.id, id);
    const c = center(shape);
    centers.set(id, c);
    const node: SkeletonNode = {
      id,
      label,
      source: shape.origin ?? "croquis",
      at: placeIn(c, extent),
    };
    drawn[id] = shape.id;
    if (rest.length) node.sub = rest.join(" · ");
    if (shape.type === "ellipse") node.kind = "circle";
    const group = groupOf(shape);
    if (group) node.group = group;
    nodes.push(node);
  }
  for (const t of designated) {
    const label = clean(t.text);
    const id = unique(slug(label), taken, `n${nodes.length + 1}`);
    idOf.set(t.id, id);
    const c = center(textBox(t));
    centers.set(id, c);
    const node: SkeletonNode = {
      id,
      label,
      source: t.origin ?? "croquis",
      at: placeIn(c, extent),
    };
    drawn[id] = t.id;
    const group = groupOf(textBox(t));
    if (group) node.group = group;
    nodes.push(node);
  }

  // Flèches : liens, ou flèches ouvertes vers rien.
  const links: Link[] = [];
  const open: Skeleton["open"] = [];
  // Retour de William (alpha 0.10.0-7) : un bout que le dessin n'a pas
  // accroché vise quand même quelque chose. Dans un cadre (ou sur son bord),
  // hors de ses boîtes : le cadre ; sinon la boîte la plus proche.
  const frameTarget = (frame: SketchShape, p: Point) => {
    const split = columns.get(frame.id);
    if (!split) return idOf.get(frame.id);
    return split.reduce((a, b) =>
      Math.abs(b.x - p.x) < Math.abs(a.x - p.x) ? b : a,
    ).id;
  };
  const aimedAt = (p: Point, max: number, except?: string) => {
    if (!leaves.some((s) => distanceToShape(p, s) === 0)) {
      const frame = frames
        .filter((f) => distanceToShape(p, f) <= SNAP_DISTANCE)
        .sort((a, b) => a.w * a.h - b.w * b.h)[0];
      const id = frame && frameTarget(frame, p);
      if (id && id !== except) return id;
    }
    let best: { id: string; d: number } | undefined;
    const consider = (id: string | undefined, d: number) => {
      if (id && id !== except && d <= max && (!best || d < best.d)) {
        best = { id, d };
      }
    };
    for (const s of leaves) consider(idOf.get(s.id), distanceToShape(p, s));
    for (const t of designated) {
      consider(idOf.get(t.id), distanceToBox(p, textBox(t)));
    }
    return best?.id;
  };
  const endId = (p: Point, attached?: string, other?: string) => {
    if (attached && idOf.has(attached)) return idOf.get(attached);
    const t = freeEnd(p, attached);
    return t ? idOf.get(t.id) : aimedAt(p, AIM_DISTANCE, other);
  };
  for (const a of arrows) {
    const start = { x: a.x1, y: a.y1 };
    const end = { x: a.x2, y: a.y2 };
    let from = endId(start, a.from);
    let to = endId(end, a.to, from);
    // Aucune flèche dessinée n'est jetée : un départ qui ne vise rien part
    // de la forme la plus proche ; une flèche sans aucun bout rattaché relie
    // les deux formes les plus proches de ses bouts.
    if (!from && !to) to = aimedAt(end, Number.POSITIVE_INFINITY);
    if (!from && to) from = aimedAt(start, Number.POSITIVE_INFINITY, to);
    const labelText = a.label
      ? texts.find((t) => t.id === a.label && clean(t.text))
      : undefined;
    const label = labelText ? clean(labelText.text) : undefined;
    if (from && to && from !== to) {
      links.push({
        from,
        to,
        source: a.origin ?? "croquis",
        ...(label ? { label } : {}),
        // Issue 990 : un trait sans pointe reste un lien, sans sens.
        ...(a.heads && a.heads !== "end" ? { heads: a.heads } : {}),
      });
    } else if (from && !to) {
      open.push({ from, ...(label ? { label } : {}) });
    }
  }

  // Textes libres restants : questions en notes, titre en haut, le reste au
  // modèle.
  const rest = [...free.filter((t) => !designated.has(t)), ...frameLoose];
  const drawnTop = Math.min(
    ...[...shapes, ...[...designated].map(textBox)].map((b) => b.y),
  );
  const titleText = rest
    .filter((t) => !isQuestion(clean(t.text)))
    .filter((t) => textBox(t).y + textBox(t).h <= drawnTop)
    .sort((a, b) => a.y - b.y || a.x - b.x)[0];
  const nodeShapes = leaves.map((s) => ({ s, id: idOf.get(s.id)! }));
  const nearestNode = (p: Point) => {
    let best: { id: string; d: number } | undefined;
    for (const { s, id } of nodeShapes) {
      const d = distanceToShape(p, s);
      if (!best || d < best.d) best = { id, d };
    }
    for (const t of designated) {
      const d = distanceToBox(p, textBox(t));
      if (!best || d < best.d) best = { id: idOf.get(t.id)!, d };
    }
    return best?.id;
  };
  const loose: Skeleton["loose"] = [];
  for (const t of rest) {
    if (t === titleText) continue;
    const label = clean(t.text);
    const c = center(textBox(t));
    const near = nearestNode(c);
    if (isQuestion(label)) {
      const id = unique(slug(label), taken, `n${nodes.length + 1}`);
      nodes.push({
        id,
        label,
        kind: "note",
        source: "croquis",
        at: placeIn(c, extent),
      });
      centers.set(id, c);
      if (near) {
        links.push({
          from: id,
          to: near,
          stroke: "pointillé",
          source: "croquis",
        });
      }
      continue;
    }
    loose.push({
      id: `t${loose.length + 1}`,
      text: label,
      ...(near ? { near } : {}),
    });
  }

  if (!nodes.length && !loose.length) return null;

  // Sens de lecture : chaque lien vote (vertical s'il descend au moins
  // d'une demi-largeur), sinon la forme du dessin.
  let across = 0;
  let down = 0;
  for (const l of links) {
    const a = centers.get(l.from);
    const b = centers.get(l.to);
    if (!a || !b || l.stroke === "pointillé") continue;
    if (Math.abs(b.y - a.y) >= Math.abs(b.x - a.x) / 2) down += 1;
    else across += 1;
  }
  const direction =
    across || down
      ? down > across
        ? "bas"
        : "droite"
      : extent.h > extent.w
        ? "bas"
        : "droite";

  const drawnLinks = links.filter((l) => l.stroke !== "pointillé");
  const boxes = nodes.filter((n) => n.kind !== "note").map((n) => n.id);
  // Type de repli, sans réponse du modèle : des cadres font un flux.
  const type = groups.length ? "flux" : guessType(boxes, drawnLinks);

  const ends = boxes.filter((id) => {
    if (open.some((o) => o.from === id)) return true;
    const incoming = drawnLinks.some((l) => l.to === id);
    const outgoing = drawnLinks.some((l) => l.from === id);
    return incoming && !outgoing;
  });

  return {
    type,
    direction,
    title: titleText ? clean(titleText.text) : "",
    groups,
    nodes,
    links,
    open,
    loose,
    ends,
    written: texts.map((t) => clean(t.text)).filter(Boolean),
    declined: scene.declined ?? [],
    drawn,
  };
}

/** Le squelette tel que le modèle le lit (JSON, sans les champs internes). */
export function skeletonForModel(skeleton: Skeleton): string {
  return JSON.stringify(
    {
      direction: skeleton.direction,
      title: skeleton.title,
      groups: skeleton.groups,
      nodes: skeleton.nodes.map(({ source: _s, ...node }) => node),
      links: skeleton.links.map(({ source: _s, ...link }) => link),
      openArrows: skeleton.open,
      looseTexts: skeleton.loose,
      canFinishFrom: skeleton.ends,
    },
    null,
    1,
  );
}
