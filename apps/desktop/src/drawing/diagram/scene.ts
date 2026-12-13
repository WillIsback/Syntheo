// Scène d'un schéma mis au propre (mode Dessin, issue 758), « couche 2 » de
// l'étude moteur-draw-deux-styles : le contenu produit par le modèle (nœuds,
// liens, groupes, provenance) plus la géométrie calculée par Syntheo
// (positions, tons, routes, graines). Le modèle ne fournit jamais de
// coordonnées ni de couleurs ; cette scène est ce que le moteur dessine.

import { z } from "zod";

import { DIAGRAM_ICONS } from "../describe/diagram-schema";

export const DIAGRAM_TYPES = ["processus", "organigramme", "flux"] as const;
export const DIAGRAM_STYLES = ["diagramme", "tableau"] as const;
export type DiagramStyle = (typeof DIAGRAM_STYLES)[number];

const id = z.string().regex(/^[a-z0-9-]{1,24}$/);
const origin = z.enum(["croquis", "ajout"]);
const point = z.tuple([z.number(), z.number()]);

const node = z.object({
  id,
  label: z.string().max(48),
  sub: z.string().max(40).optional(),
  person: z.string().max(24).optional(),
  group: id.optional(),
  /** Icône Hugeicons choisie par le modèle, devant le libellé. */
  icon: z.enum(DIAGRAM_ICONS).optional(),
  kind: z.enum(["box", "circle", "note"]).default("box"),
  weight: z.enum(["normal", "fort"]).default("normal"),
  origin,
});

const group = z.object({ id, label: z.string().max(32), origin });

const link = z.object({
  from: id,
  to: id,
  label: z.string().max(24).optional(),
  stroke: z.enum(["plein", "pointillé"]).default("plein"),
  /** Pointes (issue 990) ; absent : une pointe à l'arrivée. */
  heads: z.enum(["none", "end", "both"]).optional(),
  origin,
  /** Route calculée, de l'origine à la pointe. */
  points: z.array(point).min(2).max(32),
  labelAt: point.optional(),
});

const box = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  /** Rang du ton de catégorie (0 à 4), absent : neutre. */
  tone: z.number().int().min(0).max(4).optional(),
  seed: z.number().int().nonnegative(),
});

const sceneShape = z.object({
  version: z.literal(1),
  type: z.enum(DIAGRAM_TYPES),
  title: z.string().max(60).default(""),
  /** `null` : suit la préférence ; sinon le style forcé pour ce schéma. */
  style: z.enum(DIAGRAM_STYLES).nullable().default(null),
  width: z.number().positive().max(4000),
  height: z.number().positive().max(4000),
  groups: z.array(group).max(5),
  nodes: z.array(node).min(1).max(20),
  links: z.array(link).max(30),
  el: z.record(z.string(), box),
});

export const diagramSceneSchema = sceneShape.superRefine((scene, ctx) => {
  const nodeIds = new Set(scene.nodes.map((n) => n.id));
  const groupIds = new Set(scene.groups.map((g) => g.id));
  for (const key of [...nodeIds, ...groupIds]) {
    if (!scene.el[key]) {
      ctx.addIssue({ code: "custom", message: `géométrie absente : ${key}` });
    }
  }
  if (scene.nodes.filter((n) => n.weight === "fort").length > 1) {
    ctx.addIssue({ code: "custom", message: "un seul nœud mis en avant" });
  }
  for (const n of scene.nodes) {
    if (n.group && !groupIds.has(n.group)) {
      ctx.addIssue({ code: "custom", message: `groupe inconnu : ${n.group}` });
    }
  }
  for (const l of scene.links) {
    for (const end of [l.from, l.to]) {
      if (!nodeIds.has(end) && !groupIds.has(end)) {
        ctx.addIssue({ code: "custom", message: `lien orphelin : ${end}` });
      }
    }
  }
});

export type DiagramScene = z.infer<typeof diagramSceneSchema>;
export type DiagramSceneInput = z.input<typeof diagramSceneSchema>;
export type DiagramNode = DiagramScene["nodes"][number];
export type DiagramLink = DiagramScene["links"][number];
export type DiagramBox = DiagramScene["el"][string];

export function parseDiagramScene(value: unknown) {
  return diagramSceneSchema.safeParse(value);
}

/**
 * Provenances présentes : la légende « Votre croquis / Complété par
 * Syntheo » ne s'affiche que si les deux le sont.
 */
export function provenanceOf(
  scene: Pick<DiagramSceneInput, "nodes" | "links">,
) {
  const all = [...scene.nodes, ...scene.links].map((item) => item.origin);
  return { croquis: all.includes("croquis"), ajout: all.includes("ajout") };
}
