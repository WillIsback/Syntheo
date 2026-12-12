// Gabarit « organigramme » (spec § 5) : trois niveaux au plus, du haut vers
// le bas. Un groupe est un bloc qui range ses membres en rangée ; un lien
// vers un membre compte pour son groupe dans le calcul des niveaux. Les
// rangées trop larges passent à la ligne ; les notes vont en dessous.
import type { Diagram } from "../describe/diagram-schema";
import type { DiagramScene } from "../diagram/scene";
import {
  type Box,
  contentTop,
  DESIGN_WIDTH,
  GROUP_PAD,
  GROUP_TOP,
  type LayoutOptions,
  MARGIN,
  naturalWidth,
  nodeHeight,
} from "./common";
import { assemble, placeNotes } from "./place";

const MAX_LEVEL = 2;
const UNIT_GAP = 24;
const MEMBER_GAP = 16;
const LEVEL_GAP = 56;
const WRAP_GAP = 32;

type Unit = { id: string; members: string[]; w: number; h: number };

/** Niveau de chaque bloc, par parcours en largeur depuis les racines. */
export function unitLevels(units: string[], edges: [string, string][]) {
  const incoming = new Map(units.map((u) => [u, 0]));
  for (const [, to] of edges) incoming.set(to, (incoming.get(to) ?? 0) + 1);
  const roots = units.filter((u) => incoming.get(u) === 0);
  const level = new Map<string, number>();
  const queue = roots.length ? [...roots] : units.slice(0, 1);
  for (const root of queue) level.set(root, 0);
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    for (const [from, to] of edges) {
      if (from !== at || level.has(to)) continue;
      level.set(to, Math.min(MAX_LEVEL, level.get(at)! + 1));
      queue.push(to);
    }
  }
  const hasEdges = edges.length > 0;
  for (const u of units) {
    if (!level.has(u)) level.set(u, hasEdges ? MAX_LEVEL : 0);
  }
  // Ordre de découverte, puis ordre du modèle.
  const order = [...queue, ...units.filter((u) => !queue.includes(u))];
  return { level, order };
}

export function layoutOrganigramme(
  diagram: Diagram,
  o: LayoutOptions,
): DiagramScene {
  const width = o.width ?? DESIGN_WIDTH;
  const avail = width - MARGIN * 2;
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const people = diagram.nodes.filter((n) => n.kind !== "note");
  const unitOf = (id: string) => byId.get(id)?.group ?? id;

  const memberSize = new Map(
    people.map((n) => {
      const w = naturalWidth(n, o);
      return [n.id, { w, h: nodeHeight(n, w, o) }] as const;
    }),
  );

  const units = new Map<string, Unit>();
  for (const group of diagram.groups) {
    const members = people.filter((n) => n.group === group.id).map((n) => n.id);
    units.set(group.id, { id: group.id, members, ...groupSize(members) });
  }
  for (const n of people) {
    if (!n.group)
      units.set(n.id, { id: n.id, members: [], ...memberSize.get(n.id)! });
  }

  function groupSize(members: string[]) {
    const rows = memberRows(members);
    const w = Math.max(
      160,
      ...rows.map((r) => rowWidth(r, MEMBER_GAP) + GROUP_PAD * 2),
    );
    const h =
      GROUP_TOP +
      rows.reduce(
        (sum, r) => sum + Math.max(...r.map((m) => memberSize.get(m)!.h)),
        0,
      ) +
      (rows.length - 1) * MEMBER_GAP +
      GROUP_PAD;
    return { w, h: Math.max(h, GROUP_TOP + 40) };
  }

  function rowWidth(
    ids: string[],
    gap: number,
    size = (id: string) => memberSize.get(id)!.w,
  ) {
    return (
      ids.reduce((sum, id) => sum + size(id), 0) +
      Math.max(0, ids.length - 1) * gap
    );
  }

  function memberRows(members: string[]) {
    const rows: string[][] = [];
    let row: string[] = [];
    for (const m of members) {
      if (
        row.length &&
        rowWidth([...row, m], MEMBER_GAP) + GROUP_PAD * 2 > avail
      ) {
        rows.push(row);
        row = [];
      }
      row.push(m);
    }
    if (row.length || !rows.length) rows.push(row);
    return rows.filter((r) => r.length);
  }

  const edges: [string, string][] = [];
  for (const link of diagram.links) {
    if (
      byId.get(link.from)?.kind === "note" ||
      byId.get(link.to)?.kind === "note"
    )
      continue;
    const from = unitOf(link.from);
    const to = unitOf(link.to);
    if (from !== to && units.has(from) && units.has(to)) edges.push([from, to]);
  }
  const { level, order } = unitLevels([...units.keys()], edges);

  const boxes = new Map<string, Box>();
  let y = contentTop(diagram);
  let bottom = y;
  for (let l = 0; l <= MAX_LEVEL; l++) {
    const inLevel = order
      .filter((u) => level.get(u) === l)
      .map((u) => units.get(u)!);
    // Rangées du niveau, passées à la ligne si trop larges.
    const rows: Unit[][] = [];
    let row: Unit[] = [];
    for (const unit of inLevel) {
      const w = row.reduce((s, u) => s + u.w + UNIT_GAP, 0) + unit.w;
      if (row.length && w > avail) {
        rows.push(row);
        row = [];
      }
      row.push(unit);
    }
    if (row.length) rows.push(row);
    for (const r of rows) {
      const rowW = r.reduce((s, u) => s + u.w, 0) + (r.length - 1) * UNIT_GAP;
      let x = MARGIN + Math.max(0, (avail - rowW) / 2);
      const rowH = Math.max(...r.map((u) => u.h));
      for (const unit of r) {
        boxes.set(unit.id, { x, y, w: unit.w, h: unit.h });
        if (unit.members.length) placeMembers(unit, x, y);
        x += unit.w + UNIT_GAP;
      }
      bottom = y + rowH;
      y = bottom + (r === rows[rows.length - 1] ? LEVEL_GAP : WRAP_GAP);
    }
  }

  function placeMembers(unit: Unit, x: number, top: number) {
    let my = top + GROUP_TOP;
    for (const r of memberRows(unit.members)) {
      const rw = rowWidth(r, MEMBER_GAP);
      let mx = x + (unit.w - rw) / 2;
      const rh = Math.max(...r.map((m) => memberSize.get(m)!.h));
      for (const m of r) {
        const size = memberSize.get(m)!;
        boxes.set(m, { x: mx, y: my, w: size.w, h: size.h });
        mx += size.w + MEMBER_GAP;
      }
      my += rh + MEMBER_GAP;
    }
  }

  // Un groupe sans membre garde sa place de bloc.
  bottom = placeNotes(diagram, boxes, bottom, o);
  return assemble(diagram, boxes, bottom, o);
}
