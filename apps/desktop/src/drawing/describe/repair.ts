// Réparation déterministe de la réponse du modèle, avant le rendu (spec
// § 4.2), d'après les défauts vus à la sonde (§ 7) : identifiants
// normalisés, nœud homonyme d'un groupe fusionné avec lui (ses liens vont au
// groupe), titre jamais en nœud, liens orphelins, boucles et doublons
// retirés, un seul nœud fort, libellés coupés avec « … », bornes. Puis le
// schéma strict ; `null` si rien d'utilisable ne reste.
import {
  type Diagram,
  type DiagramDraft,
  DIAGRAM_LIMITS as L,
  diagramSchema,
} from "./diagram-schema";

type Node = Diagram["nodes"][number];
type Link = Diagram["links"][number];

export function fold(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function slug(value: string): string {
  return fold(value)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, L.id)
    .replace(/-+$/, "");
}

function sameLabel(value: string): string {
  return fold(value).replace(/\s+/g, " ").trim();
}

/**
 * Texte coupé à `max` caractères avec « … ». Sur une ligne, sauf avec
 * `keepLines` : les lignes écrites d'un libellé de boîte sont gardées
 * (issue 991), seuls les espaces horizontaux et les lignes vides partent.
 */
export function truncateLabel(
  value: string,
  max: number,
  keepLines = false,
): string {
  const text = keepLines
    ? value
        .split("\n")
        .map((line) => line.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .join("\n")
    : value.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function unique(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n++) {
    const suffix = `-${n}`;
    id = `${base.slice(0, L.id - suffix.length)}${suffix}`;
  }
  return id;
}

export function repairDiagram(draft: DiagramDraft): Diagram | null {
  const remap = new Map<string, string>();
  const taken = new Set<string>();

  const groups: Diagram["groups"] = [];
  const groupByLabel = new Map<string, string>();
  for (const group of draft.groups) {
    const label = truncateLabel(group.label, L.groupLabel);
    const id = slug(group.id) || slug(group.label);
    if (!label || !id || taken.has(id) || groups.length >= L.groups) continue;
    taken.add(id);
    remap.set(group.id, id);
    groups.push({ id, label });
    groupByLabel.set(sameLabel(group.label), id);
  }

  const referenced = new Set(draft.links.flatMap((l) => [l.from, l.to]));
  const title = sameLabel(draft.title);
  const nodes: Node[] = [];
  let hasStrong = false;
  for (const raw of draft.nodes) {
    const label = truncateLabel(raw.label, L.nodeLabel, true);
    const base = slug(raw.id) || slug(raw.label);
    if (!label || !base) continue;
    const asGroup = groupByLabel.get(sameLabel(raw.label));
    if (asGroup) {
      remap.set(raw.id, asGroup);
      continue;
    }
    if (title && sameLabel(raw.label) === title && !referenced.has(raw.id)) {
      continue;
    }
    if (nodes.length >= L.nodes) continue;
    // Identifiant déjà pris par un nœud : le premier reste. Pris par un
    // groupe : le nœud reçoit un autre identifiant, les liens vont au groupe.
    const known = remap.get(raw.id);
    if (known && !groups.some((g) => g.id === known)) continue;
    const id = unique(base, taken);
    taken.add(id);
    if (!known) remap.set(raw.id, id);

    const node: Node = { id, label, source: raw.source };
    const sub = raw.sub ? truncateLabel(raw.sub, L.sub) : "";
    if (sub) node.sub = sub;
    const person = raw.person ? truncateLabel(raw.person, L.person) : "";
    if (person) node.person = person;
    if (raw.group) {
      const group = remap.get(raw.group) ?? slug(raw.group);
      if (groups.some((g) => g.id === group)) node.group = group;
    }
    if (raw.kind) node.kind = raw.kind;
    if (raw.icon) node.icon = raw.icon;
    if (raw.weight === "fort") {
      node.weight = hasStrong ? "normal" : "fort";
      hasStrong = true;
    } else if (raw.weight) {
      node.weight = raw.weight;
    }
    nodes.push(node);
  }
  if (!nodes.length) return null;

  const ends = new Set([...taken]);
  const links: Link[] = [];
  const seen = new Set<string>();
  for (const raw of draft.links) {
    const from = remap.get(raw.from) ?? slug(raw.from);
    const to = remap.get(raw.to) ?? slug(raw.to);
    const key = `${from}>${to}`;
    if (!ends.has(from) || !ends.has(to) || from === to || seen.has(key)) {
      continue;
    }
    if (links.length >= L.links) break;
    seen.add(key);
    const link: Link = { from, to, source: raw.source };
    const label = raw.label ? truncateLabel(raw.label, L.linkLabel) : "";
    if (label) link.label = label;
    if (raw.stroke) link.stroke = raw.stroke;
    if (raw.heads && raw.heads !== "end") link.heads = raw.heads;
    links.push(link);
  }

  const parsed = diagramSchema.safeParse({
    type: draft.type,
    title: truncateLabel(draft.title, L.title),
    direction: draft.direction,
    groups,
    nodes,
    links,
  });
  return parsed.success ? parsed.data : null;
}
