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
/** Marge de part et d'autre d'un libellé posé dans l'écart. */
const LABEL_ROOM = 8;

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
    // Largeur minimale de chaque étape : son plus long mot (un mot coupé
    // en deux se lit mal), et la place de son détail et de sa personne
    // repliés sur deux lignes chacun (QA 0.10.0-18, D-C2 bis).
    const need = new Map(
      order.map((id) => {
        const step = byId.get(id)!;
        const words = step.label.split(/\s+/).map((w) => o.measureLabel(w));
        const details = secondLines(step).map(
          (line) => twoLineWidth(line, o.measureSub) - 8,
        );
        const text = Math.ceil(Math.max(0, ...words, ...details));
        const w = text + NODE_PAD * 2 + 8 + (step.icon ? ICON_SPACE : 0);
        return [id, Math.max(STEP_MIN_W, w)] as const;
      }),
    );
    const rows = arrangeRows(diagram, order, need, avail, o);
    for (const row of rows) {
      const rowW =
        row.widths.reduce((sum, w) => sum + w, 0) +
        row.gaps.reduce((sum, g) => sum + g, 0);
      // Rangées alignées à gauche quand il y en a plusieurs, centrée sinon.
      let x = rows.length > 1 ? MARGIN : MARGIN + (avail - rowW) / 2;
      const heights = row.ids.map((id, i) =>
        nodeHeight(byId.get(id)!, row.widths[i]!, o),
      );
      const rowH = Math.max(...heights);
      row.ids.forEach((id, i) => {
        const w = row.widths[i]!;
        boxes.set(id, {
          x,
          y: y + (rowH - heights[i]!) / 2,
          w,
          h: heights[i]!,
        });
        x += w + (row.gaps[i] ?? 0);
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

type Row = { ids: string[]; widths: number[]; gaps: number[] };

/**
 * Écart entre deux étapes voisines : assez large pour le libellé du premier
 * lien qui les relie, que la flèche y passe droite (QA 0.10.0-18, D-C1 bis).
 */
function gapBetween(diagram: Diagram, a: string, b: string, o: LayoutOptions) {
  const link = diagram.links.find(
    (l) => (l.from === a && l.to === b) || (l.from === b && l.to === a),
  );
  const label = link?.label?.trim();
  if (!label) return COL_GAP;
  return Math.max(COL_GAP, Math.ceil(o.measureLink(label)) + 8 + LABEL_ROOM);
}

/**
 * Étapes en rangées de cinq au plus. Pour chaque nombre de colonnes, du plus
 * grand au plus petit : des boîtes de même largeur si elles tiennent. Si
 * seul un écart élargi pour un libellé les en empêche, chacune prend sa
 * largeur minimale, le reste partagé ; sinon une colonne de moins.
 */
function arrangeRows(
  diagram: Diagram,
  order: string[],
  need: Map<string, number>,
  avail: number,
  o: LayoutOptions,
): Row[] {
  const chunk = (cols: number) => {
    const rows: { ids: string[]; gaps: number[] }[] = [];
    for (let start = 0; start < order.length; start += cols) {
      const ids = order.slice(start, start + cols);
      const gaps = ids
        .slice(1)
        .map((id, i) => gapBetween(diagram, ids[i]!, id, o));
      rows.push({ ids, gaps });
    }
    return rows;
  };
  const sum = (values: number[]) => values.reduce((s, v) => s + v, 0);
  for (
    let cols = Math.min(PER_ROW, Math.max(order.length, 1));
    cols >= 1;
    cols--
  ) {
    const rows = chunk(cols);
    // Même largeur pour toutes, celle des rangées pleines.
    const full = rows.filter((r) => r.ids.length === cols);
    const uniform = Math.min(
      NODE_MAX_W,
      ...(full.length ? full : rows).map(
        (r) => (avail - sum(r.gaps)) / r.ids.length,
      ),
    );
    const widest = Math.max(...order.map((id) => need.get(id)!));
    // Sans libellé dans les écarts, des boîtes égales ne tiendraient pas
    // non plus : une colonne de moins, comme toujours.
    const plain = Math.min(NODE_MAX_W, (avail - (cols - 1) * COL_GAP) / cols);
    if (plain < widest && cols > 1) continue;
    if (uniform >= widest || cols === 1) {
      const w = Math.max(STEP_MIN_W, uniform);
      return rows.map((r) => ({ ...r, widths: r.ids.map(() => w) }));
    }
    // Chacune à sa largeur, le reste de la rangée partagé à parts égales.
    const fits = rows.every(
      (r) => sum(r.ids.map((id) => need.get(id)!)) + sum(r.gaps) <= avail,
    );
    if (fits) {
      return rows.map((r) => {
        const spare =
          (avail - sum(r.gaps) - sum(r.ids.map((id) => need.get(id)!))) /
          r.ids.length;
        return {
          ...r,
          widths: r.ids.map((id) =>
            Math.min(NODE_MAX_W, Math.floor(need.get(id)! + spare)),
          ),
        };
      });
    }
  }
  return [];
}

/** Plus petite largeur où `line` tient sur deux lignes, coupée entre deux mots. */
function twoLineWidth(line: string, measure: (text: string) => number) {
  const words = line.split(/\s+/).filter(Boolean);
  let best = measure(words.join(" "));
  for (let k = 1; k < words.length; k++) {
    best = Math.min(
      best,
      Math.max(
        measure(words.slice(0, k).join(" ")),
        measure(words.slice(k).join(" ")),
      ),
    );
  }
  return best;
}
