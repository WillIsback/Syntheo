// Gabarit « processus » (spec § 5) : les étapes en rangées de cinq au plus,
// lues de gauche à droite, ou en colonne pour une lecture de haut en bas ;
// les notes de vigilance en dessous.
import type { Diagram } from "../describe/diagram-schema";
import { ICON_SPACE } from "../diagram/paint";
import type { DiagramScene } from "../diagram/scene";
import {
  type Box,
  contentTop,
  DESIGN_WIDTH,
  GROUP_TOP,
  type LayoutOptions,
  MARGIN,
  NODE_MAX_W,
  NODE_PAD,
  nodeHeight,
  secondLines,
} from "./common";
import { assemble, placeGroups, placeNotes } from "./place";

const PER_ROW = 5;
const COL_GAP = 28;
const ROW_GAP = 48;
const COLUMN_W = 260;
const COLUMN_GAP = 40;
const STEP_MIN_W = 96;

/** Étapes dans l'ordre des liens (tri topologique stable), sinon du modèle. */
export function stepOrder(diagram: Diagram): string[] {
  const steps = diagram.nodes.filter((n) => n.kind !== "note").map((n) => n.id);
  const isStep = new Set(steps);
  const incoming = new Map(steps.map((id) => [id, 0]));
  const next = new Map<string, string[]>(steps.map((id) => [id, []]));
  for (const link of diagram.links) {
    if (!isStep.has(link.from) || !isStep.has(link.to)) continue;
    next.get(link.from)!.push(link.to);
    incoming.set(link.to, incoming.get(link.to)! + 1);
  }
  const order: string[] = [];
  const done = new Set<string>();
  while (order.length < steps.length) {
    // Première étape prête dans l'ordre du modèle ; un cycle se rompt sur
    // la première restante.
    const ready =
      steps.find((id) => !done.has(id) && incoming.get(id) === 0) ??
      steps.find((id) => !done.has(id))!;
    done.add(ready);
    order.push(ready);
    for (const to of next.get(ready)!) {
      incoming.set(to, incoming.get(to)! - 1);
    }
  }
  return order;
}

export function layoutProcessus(
  diagram: Diagram,
  o: LayoutOptions,
): DiagramScene {
  const width = o.width ?? DESIGN_WIDTH;
  const avail = width - MARGIN * 2;
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const order = stepOrder(diagram);
  const boxes = new Map<string, Box>();
  let y = contentTop(diagram) + (diagram.groups.length ? GROUP_TOP : 0);
  let bottom = y;

  if (diagram.direction === "bas") {
    const w = Math.min(COLUMN_W, avail);
    const x = MARGIN + (avail - w) / 2;
    for (const id of order) {
      const h = nodeHeight(byId.get(id)!, w, o);
      boxes.set(id, { x, y, w, h });
      bottom = y + h;
      y = bottom + COLUMN_GAP;
    }
  } else {
    // Cinq étapes par rangée au plus, moins si le plus long mot d'une étape
    // ne tiendrait pas dans sa boîte (un mot coupé en deux se lit mal), ni
    // son détail ou sa personne, écrits sur une ligne (QA 0.10.0-17, D-C2).
    const needed = Math.max(
      0,
      ...order.map((id) => {
        const step = byId.get(id)!;
        const words = step.label.split(/\s+/).map((w) => o.measureLabel(w));
        const details = secondLines(step).map((l) => o.measureSub(l) - 8);
        return (
          Math.ceil(Math.max(0, ...words, ...details)) +
          NODE_PAD * 2 +
          8 +
          (step.icon ? ICON_SPACE : 0)
        );
      }),
    );
    let cols = Math.min(PER_ROW, Math.max(order.length, 1));
    const widthFor = (c: number) =>
      Math.min(NODE_MAX_W, (avail - (c - 1) * COL_GAP) / c);
    while (cols > 1 && widthFor(cols) < needed) cols--;
    const w = Math.max(STEP_MIN_W, widthFor(cols));
    const perRow = cols;
    for (let start = 0; start < order.length; start += perRow) {
      const row = order.slice(start, start + perRow);
      const rowW = row.length * w + (row.length - 1) * COL_GAP;
      // Rangées alignées à gauche quand il y en a plusieurs, centrée sinon.
      let x = order.length > perRow ? MARGIN : MARGIN + (avail - rowW) / 2;
      const heights = row.map((id) => nodeHeight(byId.get(id)!, w, o));
      const rowH = Math.max(...heights);
      row.forEach((id, i) => {
        boxes.set(id, {
          x,
          y: y + (rowH - heights[i]!) / 2,
          w,
          h: heights[i]!,
        });
        x += w + COL_GAP;
      });
      bottom = y + rowH;
      y = bottom + ROW_GAP;
    }
  }

  placeGroups(diagram, boxes);
  bottom = Math.max(bottom, ...[...boxes.values()].map((b) => b.y + b.h));
  bottom = placeNotes(diagram, boxes, bottom, o);
  return assemble(diagram, boxes, bottom, o);
}
