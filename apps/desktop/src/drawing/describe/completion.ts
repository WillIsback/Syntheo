// Compléments du modèle au squelette (spec § 12.1 et 12.2, issue 971), et
// leur fusion par le code. Le modèle ne renvoie que ce qu'il ajoute ; chaque
// ajout est contrôlé :
// - un détail ou un responsable ne va qu'à une boîte qui existe ;
// - une correction de libellé n'est gardée que si elle reste proche du mot
//   écrit (une faute), ou si la boîte n'avait pas de texte ;
// - un nœud ajouté (5 au plus) termine le schéma : il part d'une boîte où le
//   dessin s'arrête (`ends`) ou d'un nœud déjà ajouté, n'a qu'un lien
//   entrant, et n'est jamais une personne seule (→ `person`) ni un chiffre
//   seul (→ `sub`) ; il est marqué « ajout ».
// Le squelette seul, sans réponse, donne déjà un schéma valide.
import { z } from "zod";

import {
  type Diagram,
  DIAGRAM_ICONS,
  DIAGRAM_LIMITS as L,
  DIAGRAM_TYPES,
  type DiagramDraft,
} from "./diagram-schema";
import { fold, repairDiagram, slug, truncateLabel } from "./repair";
import type { Skeleton } from "./skeleton";

export const MAX_COMPLETIONS = 5;

const text = z.string().catch("");
const optional = <T extends z.ZodType>(schema: T) =>
  schema.optional().catch(undefined);

/** Réponse du modèle : tout est facultatif, une valeur fausse est ignorée. */
export const completionSchema = z.object({
  type: optional(z.enum(DIAGRAM_TYPES)),
  direction: optional(z.enum(["droite", "bas"])),
  details: z
    .array(
      z.object({
        id: text,
        sub: optional(z.string()),
        person: optional(z.string()),
        icon: optional(z.enum(DIAGRAM_ICONS)),
        weight: optional(z.enum(["normal", "fort"])),
      }),
    )
    .catch([]),
  labels: z.array(z.object({ id: text, label: text })).catch([]),
  looseTexts: z
    .array(
      z.object({
        id: text,
        as: z.enum(["node", "note", "title", "detail", "ignore"]).catch("node"),
        of: optional(z.string()),
      }),
    )
    .catch([]),
  links: z
    .array(z.object({ from: text, to: text, label: optional(z.string()) }))
    .catch([]),
  completions: z
    .array(
      z.object({
        from: text,
        label: text,
        what: optional(z.enum(["step", "item", "person", "figure"])),
        linkLabel: optional(z.string()),
      }),
    )
    .catch([]),
});

export type Completion = z.infer<typeof completionSchema>;

export const EMPTY_COMPLETION: Completion = {
  details: [],
  labels: [],
  looseTexts: [],
  links: [],
  completions: [],
};

function key(value: string): string {
  return fold(value)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Lettres remplacées, retirées ou interverties (deux voisines), sans en
 * ajouter : au plus `max` retouches.
 */
function fixedWithoutAdding(a: string, b: string, max: number): boolean {
  if (b.length > a.length || a.length - b.length > max) return false;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    const row: number[] = [];
    for (let j = 0; j <= b.length; j++) {
      if (i === 0) {
        row.push(j === 0 ? 0 : Number.POSITIVE_INFINITY);
        continue;
      }
      let best = rows[i - 1]![j]! + 1;
      if (j > 0) {
        best = Math.min(
          best,
          rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      }
      row.push(best);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]! <= max;
}

/**
 * Une faute corrigée : une lettre, deux au-delà de 8. Issue 978 (retour de
 * William, 0.10.0-7) : jamais une lettre ni un signe ajouté (« Presidente »
 * devenu « Presidentne » ou « President(e) »), ni un simple changement
 * d'accent ou de casse.
 */
function isSpellingFix(written: string, fixed: string): boolean {
  const signs = (v: string) => new Set(fold(v).replace(/[a-z0-9\s]/g, ""));
  const known = signs(written);
  if ([...signs(fixed)].some((c) => !known.has(c))) return false;
  const a = key(written).replace(/ /g, "");
  const b = key(fixed).replace(/ /g, "");
  if (!a || !b || a === b) return false;
  const tolerance = Math.min(a.length, b.length) >= 8 ? 2 : 1;
  return (
    Math.min(a.length, b.length) >= 4 && fixedWithoutAdding(a, b, tolerance)
  );
}

function isFigure(value: string): boolean {
  return /^[\s+\-~≈]*\d/.test(value);
}

function joinDetail(current: string | undefined, extra: string): string {
  if (!current) return extra;
  if (key(current).includes(key(extra))) return current;
  if (key(extra).includes(key(current))) return extra;
  const both = `${current} · ${extra}`;
  return both.length <= L.sub ? both : current;
}

export function completeSkeleton(
  skeleton: Skeleton,
  answer: Completion,
  /** Consigne de l'utilisateur : les ajouts peuvent partir de toute boîte. */
  options: { instructed?: boolean } = {},
): Diagram | null {
  const groups = skeleton.groups.map((g) => ({ ...g }));
  const nodes: DiagramDraft["nodes"] = skeleton.nodes.map(
    ({ at: _at, ...node }) => ({ ...node }),
  );
  const links: DiagramDraft["links"] = skeleton.links.map((l) => ({ ...l }));
  let title = skeleton.title;
  const taken = new Set([...groups, ...nodes].map((item) => item.id));
  const nodeById = (id: string | undefined) =>
    id ? nodes.find((n) => n.id === id) : undefined;
  const exists = (id: string) => taken.has(id);

  // Libellés : faute corrigée, ou boîte et cadre sans texte nommés.
  for (const { id, label } of answer.labels) {
    const value = label.trim();
    if (!value) continue;
    const target = nodeById(id) ?? groups.find((g) => g.id === id);
    if (!target) continue;
    if (!target.label || isSpellingFix(target.label, value)) {
      target.label = value;
    }
  }

  // Textes libres : le modèle dit ce qu'ils sont ; sans réponse, une boîte.
  for (const loose of skeleton.loose) {
    const said = answer.looseTexts.find((l) => l.id === loose.id);
    const as = said?.as ?? "node";
    const of = nodeById(said?.of) ?? nodeById(loose.near);
    if (as === "ignore") continue;
    if (as === "title" && !title) {
      title = loose.text;
      continue;
    }
    if (as === "detail" && of) {
      of.sub = joinDetail(of.sub, loose.text);
      continue;
    }
    const id = slug(loose.text) || loose.id;
    const nodeId = exists(id) ? `${id}-${loose.id}` : id;
    taken.add(nodeId);
    nodes.push({
      id: nodeId,
      label: loose.text,
      source: "croquis",
      ...(as === "note" ? { kind: "note" as const } : {}),
    });
    if (as === "note" && of) {
      links.push({
        from: nodeId,
        to: of.id,
        stroke: "pointillé",
        source: "croquis",
      });
    }
  }

  // Détails et responsables des boîtes dessinées.
  for (const detail of answer.details) {
    const node = nodeById(detail.id);
    if (!node || node.kind === "note") continue;
    const person = detail.person?.trim();
    if (person && !node.person) {
      // Le nom écrit sous le libellé passe en responsable.
      if (node.sub && key(node.sub) === key(person)) node.sub = undefined;
      node.person = person;
    }
    const sub = detail.sub?.trim();
    if (sub) node.sub = joinDetail(node.sub, sub);
    if (detail.icon) node.icon = detail.icon;
    if (detail.weight) node.weight = detail.weight;
  }

  // Liens manquants entre éléments existants.
  for (const link of answer.links) {
    if (!exists(link.from) || !exists(link.to) || link.from === link.to) {
      continue;
    }
    const label = link.label?.trim();
    links.push({
      from: link.from,
      to: link.to,
      source: "ajout",
      ...(label ? { label } : {}),
    });
  }

  // Nœuds ajoutés pour terminer le schéma (§ 12.2).
  const open = skeleton.open.map((o) => ({ ...o, used: false }));
  const ends = new Set(
    options.instructed
      ? skeleton.nodes.filter((n) => n.kind !== "note").map((n) => n.id)
      : skeleton.ends,
  );
  // QA 0.10.0-17 : un ajout qui en suit un autre le désigne souvent par
  // son libellé ; accepté s'il ne désigne qu'un nœud.
  const byLabel = (value: string) => {
    const wanted = key(value);
    const found = wanted ? nodes.filter((n) => key(n.label) === wanted) : [];
    return found.length === 1 ? found[0] : undefined;
  };
  let added = 0;
  for (const completion of answer.completions) {
    const label = completion.label.trim();
    const from = nodeById(completion.from) ?? byLabel(completion.from);
    if (!label || !from || !ends.has(from.id)) continue;
    if (completion.what === "person") {
      if (!from.person) from.person = label;
      continue;
    }
    if (completion.what === "figure" || isFigure(label)) {
      from.sub = joinDetail(from.sub, label);
      continue;
    }
    if (skeleton.written.some((w) => key(w) === key(label))) continue;
    // QA 0.10.0-5 (option A) : supprimé du croquis, il ne revient pas.
    if (skeleton.declined.some((d) => key(d) === key(label))) continue;
    if (added >= MAX_COMPLETIONS) break;
    added += 1;
    const base = slug(label) || `ajout-${added}`;
    let id = base;
    for (let n = 2; exists(id); n++) id = `${base}-${n}`;
    taken.add(id);
    nodes.push({
      id,
      label,
      source: "ajout",
      ...(from.group ? { group: from.group } : {}),
    });
    // Une flèche dessinée vers rien reçoit l'ajout à son bout.
    const arrow = open.find((o) => o.from === from.id && !o.used);
    if (arrow) arrow.used = true;
    const linkLabel = arrow?.label ?? completion.linkLabel?.trim();
    links.push({
      from: from.id,
      to: id,
      source: arrow ? "croquis" : "ajout",
      ...(linkLabel ? { label: linkLabel } : {}),
    });
    ends.add(id);
  }

  // Boîte dessinée restée sans texte : « … » si elle est reliée, sinon rien.
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  for (const node of nodes) {
    if (!node.label && linked.has(node.id)) node.label = "…";
  }

  return repairDiagram({
    type: answer.type ?? skeleton.type,
    direction: answer.direction ?? skeleton.direction,
    title: truncateLabel(title, L.title),
    groups,
    nodes,
    links,
  });
}
