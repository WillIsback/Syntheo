// Édition directe d'un schéma mis au propre (issue 983, spec validée par
// William) : déplacer, renommer, supprimer, sur la scène elle-même, sans
// rappeler le modèle ni refaire la mise en page. Les renommages et les
// suppressions sont aussi retenus (`SceneEdits`) pour être réappliqués au
// modèle après « Type », « Régénérer » ou « Modifier le croquis » ; les
// déplacements, eux, ne vivent que dans la scène.
import { z } from "zod";

import { DIAGRAM_LIMITS, type Diagram } from "../describe/diagram-schema";
import {
  type Box,
  groupBox,
  labelPoint,
  type LayoutOptions,
  naturalWidth,
  nodeHeight,
  routeAvoiding,
} from "../layout/common";
import type { DiagramScene } from "./scene";

export type EditTarget =
  | { kind: "node"; id: string }
  | { kind: "group"; id: string }
  | { kind: "link"; from: string; to: string };

export const sceneEditsSchema = z.object({
  /** Par identifiant de boîte ou de groupe, ou par `linkKey` d'un lien. */
  renamed: z.record(
    z.string(),
    z.object({ label: z.string().optional(), sub: z.string().optional() }),
  ),
  removed: z.array(z.string()),
  /** Des boîtes ont été déplacées à la main : « Style » garde la scène. */
  moved: z.boolean().optional(),
});

export type SceneEdits = z.infer<typeof sceneEditsSchema>;

export const EMPTY_EDITS: SceneEdits = { renamed: {}, removed: [] };

export function hasEdits(edits: SceneEdits): boolean {
  return (
    Object.keys(edits.renamed).length > 0 ||
    edits.removed.length > 0 ||
    Boolean(edits.moved)
  );
}

export function linkKey(link: { from: string; to: string }): string {
  return `${link.from}>${link.to}`;
}

export function targetKey(target: EditTarget): string {
  return target.kind === "link" ? linkKey(target) : target.id;
}

/** Bord gauche et haut que le contenu ne franchit pas (sous le surtitre). */
const MIN_X = 8;
const MIN_Y = 40;
const SIDE_MARGIN = 24;
const MAX_SIDE = 4000;
/** Largeur d'un libellé de lien sans mesure (Geist 12 px). */
const LINK_CHAR = 6.2;

const round = (v: number) => Math.round(v * 10) / 10;

type SceneNode = DiagramScene["nodes"][number];
type SceneBox = DiagramScene["el"][string];

function groupIds(scene: DiagramScene) {
  return new Set(scene.groups.map((g) => g.id));
}

/** Bas du contenu : boîtes, groupes et routes. */
function contentBounds(scene: DiagramScene) {
  let right = 0;
  let bottom = 0;
  for (const box of Object.values(scene.el)) {
    right = Math.max(right, box.x + box.w);
    bottom = Math.max(bottom, box.y + box.h);
  }
  for (const link of scene.links) {
    for (const [x, y] of link.points) {
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  return { right, bottom };
}

/** Cadres des groupes autour de leurs boîtes ; un groupe sans boîte garde le sien. */
function regroup(scene: DiagramScene): DiagramScene {
  const el = { ...scene.el };
  for (const group of scene.groups) {
    const members = scene.nodes
      .filter((n) => n.group === group.id)
      .map((n) => el[n.id])
      .filter((b): b is SceneBox => b !== undefined);
    if (!members.length) continue;
    const box = groupBox(members);
    const old = el[group.id];
    el[group.id] = {
      ...(old ?? { seed: 0 }),
      x: round(Math.max(0, box.x)),
      y: round(Math.max(0, box.y)),
      w: round(box.w),
      h: round(box.h),
    };
  }
  return { ...scene, el };
}

/** Routes des liens touchés (tous si `only` est absent), qui évitent les boîtes. */
function reroute(
  scene: DiagramScene,
  only: ReadonlySet<string> | null,
  measureLink: (text: string) => number = (t) => t.length * LINK_CHAR,
): DiagramScene {
  const groups = groupIds(scene);
  const links = scene.links.map((link) => {
    if (only && !only.has(link.from) && !only.has(link.to)) return link;
    const a = scene.el[link.from];
    const b = scene.el[link.to];
    if (!a || !b) return link;
    const obstacles: Box[] = scene.nodes
      .filter((n) => n.id !== link.from && n.id !== link.to)
      .filter((n) => !groups.has(n.id))
      .map((n) => scene.el[n.id])
      .filter((box): box is SceneBox => box !== undefined);
    const points = routeAvoiding(a, b, obstacles).slice(0, 32);
    const labelWidth = link.label ? measureLink(link.label) + 8 : 0;
    return {
      ...link,
      points,
      ...(link.label ? { labelAt: labelPoint(points, labelWidth) } : {}),
    };
  });
  return { ...scene, links };
}

/** Taille de la scène : ce qui sort à droite ou en bas reste visible. */
function fit(scene: DiagramScene, before: DiagramScene): DiagramScene {
  const old = contentBounds(before);
  const now = contentBounds(scene);
  const bottomGap = Math.max(SIDE_MARGIN, before.height - old.bottom);
  return {
    ...scene,
    width: Math.min(MAX_SIDE, Math.max(before.width, now.right + SIDE_MARGIN)),
    height: Math.min(MAX_SIDE, Math.max(before.height, now.bottom + bottomGap)),
  };
}

/** Les boîtes que déplace un geste : un groupe emporte ses boîtes. */
function movedNodes(scene: DiagramScene, ids: readonly string[]) {
  const groups = groupIds(scene);
  const moved = new Set<string>();
  for (const id of ids) {
    if (groups.has(id)) {
      for (const n of scene.nodes) if (n.group === id) moved.add(n.id);
    } else if (scene.el[id]) {
      moved.add(id);
    }
  }
  return moved;
}

/** Déplace des boîtes ou des groupes de (dx, dy), sans sortir par la gauche ni le haut. */
export function moveInScene(
  scene: DiagramScene,
  ids: readonly string[],
  dx: number,
  dy: number,
): DiagramScene {
  const moved = movedNodes(scene, ids);
  if (!moved.size || (!dx && !dy)) return scene;
  const boxes = [...moved].map((id) => scene.el[id]!);
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const ddx = Math.max(dx, MIN_X - left);
  const ddy = Math.max(dy, MIN_Y - top);
  const el = { ...scene.el };
  for (const id of moved) {
    const box = el[id]!;
    el[id] = { ...box, x: round(box.x + ddx), y: round(box.y + ddy) };
  }
  const next = reroute(regroup({ ...scene, el }), affected(scene, moved));
  return fit(next, scene);
}

/** Boîtes déplacées et groupes qui les contiennent : leurs liens bougent. */
function affected(scene: DiagramScene, moved: ReadonlySet<string>) {
  const ids = new Set(moved);
  for (const n of scene.nodes) {
    if (moved.has(n.id) && n.group) ids.add(n.group);
  }
  return ids;
}

const L = DIAGRAM_LIMITS;

function clip(text: string, max: number) {
  return text.trim().slice(0, max).trim();
}

/** Renomme une boîte (libellé et détail), un groupe ou le libellé d'un lien. */
export function renameInScene(
  scene: DiagramScene,
  target: EditTarget,
  text: { label: string; sub?: string },
  options: LayoutOptions,
): DiagramScene {
  if (target.kind === "link") {
    const label = clip(text.label, L.linkLabel);
    const links = scene.links.map((link) => {
      if (link.from !== target.from || link.to !== target.to) return link;
      const { label: _old, labelAt: _at, ...rest } = link;
      return label
        ? {
            ...rest,
            label,
            labelAt: labelPoint(link.points, options.measureLink(label) + 8),
          }
        : rest;
    });
    return { ...scene, links };
  }
  if (target.kind === "group") {
    const label = clip(text.label, L.groupLabel);
    if (!label) return scene;
    return {
      ...scene,
      groups: scene.groups.map((g) =>
        g.id === target.id ? { ...g, label } : g,
      ),
    };
  }
  const label = clip(text.label, L.nodeLabel);
  const node = scene.nodes.find((n) => n.id === target.id);
  const box = scene.el[target.id];
  if (!label || !node || !box) return scene;
  const next: SceneNode = { ...node, label };
  if (text.sub !== undefined) {
    const sub = clip(text.sub, L.sub);
    if (sub) next.sub = sub;
    else delete next.sub;
  }
  const el = { ...scene.el, [node.id]: resized(next, box, options) };
  const nodes = scene.nodes.map((n) => (n.id === node.id ? next : n));
  const after = reroute(
    regroup({ ...scene, nodes, el }),
    affected(scene, new Set([node.id])),
    options.measureLink,
  );
  return fit(after, scene);
}

/** Nouvelle taille d'une boîte pour son texte, même centre et même haut. */
function resized(node: SceneNode, box: SceneBox, options: LayoutOptions) {
  const layer = { ...node, source: node.origin };
  const w = naturalWidth(layer, options);
  const h = nodeHeight(layer, w, options);
  const x = Math.max(MIN_X, box.x + box.w / 2 - w / 2);
  return { ...box, x: round(x), w: round(w), h: round(h) };
}

/**
 * Supprime boîtes, groupes et liens. Une boîte emporte ses liens ; un groupe
 * garde ses boîtes, hors groupe. `null` : il ne resterait aucune boîte.
 */
export function removeFromScene(
  scene: DiagramScene,
  targets: readonly EditTarget[],
): DiagramScene | null {
  const nodes = new Set<string>();
  const groups = new Set<string>();
  const links = new Set<string>();
  for (const t of targets) {
    if (t.kind === "node") nodes.add(t.id);
    else if (t.kind === "group") groups.add(t.id);
    else links.add(linkKey(t));
  }
  const kept = scene.nodes.filter((n) => !nodes.has(n.id));
  if (!kept.length) return null;
  const gone = new Set([...nodes, ...groups]);
  const el = { ...scene.el };
  for (const id of gone) delete el[id];
  const next = regroup({
    ...scene,
    nodes: kept.map((n) => {
      if (!n.group || !groups.has(n.group)) return n;
      const { group: _g, ...rest } = n;
      return rest;
    }),
    groups: scene.groups.filter((g) => !groups.has(g.id)),
    links: scene.links.filter(
      (l) => !gone.has(l.from) && !gone.has(l.to) && !links.has(linkKey(l)),
    ),
    el,
  });
  return next;
}

/** Retouches d'une séance ajoutées aux précédentes. */
export function addEdits(
  edits: SceneEdits,
  change:
    | { rename: EditTarget; label: string; sub?: string }
    | { remove: readonly EditTarget[] },
): SceneEdits {
  if ("rename" in change) {
    const key = targetKey(change.rename);
    return {
      ...edits,
      renamed: {
        ...edits.renamed,
        [key]: {
          label: change.label,
          ...(change.sub !== undefined ? { sub: change.sub } : {}),
        },
      },
    };
  }
  const removed = new Set(edits.removed);
  for (const t of change.remove) removed.add(targetKey(t));
  return { ...edits, removed: [...removed] };
}

/**
 * Renommages et suppressions réappliqués au modèle (couche 1), quand
 * l'élément existe encore ; le reste est ignoré.
 */
export function applyEditsToModel(model: Diagram, edits: SceneEdits): Diagram {
  if (!Object.keys(edits.renamed).length && !edits.removed.length) {
    return model;
  }
  const removed = new Set(edits.removed);
  const rename = (key: string) => edits.renamed[key];
  const nodes = model.nodes
    .filter((n) => !removed.has(n.id))
    .map((n) => {
      const r = rename(n.id);
      if (!r) return n;
      const next = { ...n };
      const label = r.label === undefined ? "" : clip(r.label, L.nodeLabel);
      if (label) next.label = label;
      if (r.sub !== undefined) {
        const sub = clip(r.sub, L.sub);
        if (sub) next.sub = sub;
        else delete next.sub;
      }
      return next;
    });
  if (!nodes.length) return model;
  const groups = model.groups
    .filter((g) => !removed.has(g.id))
    .map((g) => {
      const label = clip(rename(g.id)?.label ?? "", L.groupLabel);
      return label ? { ...g, label } : g;
    });
  const groupSet = new Set(groups.map((g) => g.id));
  const ids = new Set([...nodes.map((n) => n.id), ...groupSet]);
  const links = model.links
    .filter((l) => ids.has(l.from) && ids.has(l.to))
    .filter((l) => !removed.has(linkKey(l)))
    .map((l) => {
      const r = rename(linkKey(l));
      if (!r || r.label === undefined) return l;
      const label = clip(r.label, L.linkLabel);
      if (label) return { ...l, label };
      const { label: _old, ...rest } = l;
      return rest;
    });
  return {
    ...model,
    groups,
    nodes: nodes.map((n) => {
      if (!n.group || groupSet.has(n.group)) return n;
      const { group: _g, ...rest } = n;
      return rest;
    }),
    links,
  };
}

/**
 * Autre style sur une scène retouchée : les positions restent, chaque boîte
 * reprend la taille de son texte dans la nouvelle police.
 */
export function restyleScene(
  scene: DiagramScene,
  options: LayoutOptions,
): DiagramScene {
  const groups = groupIds(scene);
  const el = { ...scene.el };
  for (const node of scene.nodes) {
    const box = el[node.id];
    if (box && !groups.has(node.id)) el[node.id] = resized(node, box, options);
  }
  const next = reroute(regroup({ ...scene, el }), null, options.measureLink);
  return fit(next, scene);
}
