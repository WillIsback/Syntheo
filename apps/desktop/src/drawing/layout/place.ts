// Étapes communes aux gabarits maison : notes de vigilance sous le schéma,
// boîtes des groupes, routes des liens, assemblage et validation de la scène.
import type { Diagram } from "../describe/diagram-schema";
import { type DiagramScene, diagramSceneSchema } from "../diagram/scene";
import {
  type Box,
  bottomSpace,
  contentTop,
  DESIGN_WIDTH,
  groupBox,
  type LayoutOptions,
  MARGIN,
  naturalWidth,
  nodeHeight,
  labelPoint,
  routeAvoiding,
  routeCrossings,
  type RoutePreference,
  sceneBox,
  sceneGroups,
  sceneLink,
  sceneNodes,
  toneOf,
} from "./common";

const NOTE_GAP = 40;
const NOTE_SPACING = 16;
/** Demi-hauteur d'un libellé de lien (Geist 12 px). */
const LINK_LABEL_HALF = 8;

/** Cible d'une note : l'autre bout de son premier lien. */
function noteTarget(diagram: Diagram, noteId: string): string | undefined {
  for (const link of diagram.links) {
    if (link.from === noteId) return link.to;
    if (link.to === noteId) return link.from;
  }
  return undefined;
}

/** Notes sur une rangée sous `bottom`, chacune sous sa cible si possible. */
export function placeNotes(
  diagram: Diagram,
  boxes: Map<string, Box>,
  bottom: number,
  o: LayoutOptions,
): number {
  const notes = diagram.nodes.filter((n) => n.kind === "note");
  if (!notes.length) return bottom;
  const width = o.width ?? DESIGN_WIDTH;
  const y = bottom + NOTE_GAP;
  const placed = notes.map((note) => {
    const w = naturalWidth(note, o);
    const target = boxes.get(noteTarget(diagram, note.id) ?? "");
    const want = target ? target.x + target.w / 2 - w / 2 : MARGIN;
    return { note, w, want, h: nodeHeight(note, w, o) };
  });
  placed.sort((a, b) => a.want - b.want);
  let right = MARGIN - NOTE_SPACING;
  let lowest = y;
  for (const p of placed) {
    const x = Math.min(
      Math.max(p.want, right + NOTE_SPACING),
      Math.max(MARGIN, width - MARGIN - p.w),
    );
    const finalX = Math.max(x, right + NOTE_SPACING);
    boxes.set(p.note.id, { x: finalX, y, w: p.w, h: p.h });
    right = finalX + p.w;
    lowest = Math.max(lowest, y + p.h);
  }
  return lowest;
}

/** Boîtes des groupes autour de leurs membres placés. */
export function placeGroups(diagram: Diagram, boxes: Map<string, Box>) {
  for (const group of diagram.groups) {
    if (boxes.has(group.id)) continue;
    const members = diagram.nodes
      .filter((n) => n.group === group.id)
      .map((n) => boxes.get(n.id))
      .filter((b): b is Box => b !== undefined);
    boxes.set(
      group.id,
      members.length ? groupBox(members) : { x: MARGIN, y: 0, w: 160, h: 60 },
    );
  }
}

export function assemble(
  diagram: Diagram,
  boxes: Map<string, Box>,
  bottom: number,
  o: LayoutOptions,
  prefer: RoutePreference = "vertical",
): DiagramScene {
  const tone = toneOf(diagram);
  const el: DiagramScene["el"] = {};
  for (const [id, box] of boxes) el[id] = sceneBox(id, box, tone(id));
  const groups = new Set(diagram.groups.map((g) => g.id));
  const nodeBoxes = [...boxes]
    .filter(([id]) => !groups.has(id))
    .map(([, box]) => box);
  const routed: [number, number][][] = [];
  const links = diagram.links.flatMap((link) => {
    const a = boxes.get(link.from);
    const b = boxes.get(link.to);
    if (!a || !b) return [];
    // Obstacles : les nœuds, hors les deux bouts ; les groupes se traversent.
    const obstacles = [...boxes]
      .filter(([id]) => id !== link.from && id !== link.to && !groups.has(id))
      .map(([, box]) => box);
    // Coût d'une route : ses croisements avec les liens déjà tracés, et un
    // libellé qui tomberait sur un nœud.
    const labelW = link.label ? o.measureLink(link.label) + 8 : 0;
    const cost = (route: [number, number][]) => {
      let total = 0;
      for (const other of routed) total += 150 * routeCrossings(route, other);
      if (labelW) {
        const [x, y] = labelPoint(route, labelW);
        const label = { x: x - labelW / 2, y: y - 8, w: labelW, h: 16 };
        if (nodeBoxes.some((n) => overlaps(label, n))) total += 300;
      }
      return total;
    };
    const route = routeAvoiding(a, b, obstacles, prefer, cost);
    routed.push(route);
    return [sceneLink(link, route, undefined, labelW)];
  });
  // Une route qui contourne la première rangée par le haut, ou son libellé,
  // peut monter sous le surtitre : on descend alors tout le contenu.
  const shift = Math.max(
    0,
    contentTop(diagram) -
      Math.min(
        ...links.flatMap((l) => [
          ...l.points.map(([, y]) => y),
          ...(l.labelAt ? [l.labelAt[1] - LINK_LABEL_HALF] : []),
        ]),
      ),
  );
  if (shift > 0) {
    for (const box of Object.values(el)) box.y += shift;
    for (const l of links) {
      l.points = l.points.map(([x, y]) => [x, y + shift]);
      if (l.labelAt) l.labelAt = [l.labelAt[0], l.labelAt[1] + shift];
    }
  }
  const right = Math.max(...[...boxes.values()].map((b) => b.x + b.w));
  const scene = {
    version: 1 as const,
    type: diagram.type,
    title: diagram.title,
    style: null,
    width: Math.ceil(Math.max(o.width ?? DESIGN_WIDTH, right + MARGIN)),
    height: Math.ceil(bottom + shift + bottomSpace(diagram)),
    groups: sceneGroups(diagram),
    nodes: sceneNodes(diagram),
    links,
    el,
  };
  return diagramSceneSchema.parse(scene);
}

function overlaps(a: Box, b: Box) {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  );
}
