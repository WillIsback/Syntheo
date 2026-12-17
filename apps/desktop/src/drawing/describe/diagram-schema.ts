// Couche 1 du schéma mis au propre (spec § 4.2) : ce que le modèle décrit,
// sans coordonnées, couleurs ni adresse. Deux temps :
// - `diagramDraftSchema` guide et valide la réponse du modèle (forme et
//   valeurs fermées pour le guider, mais une valeur hors liste ou `null`
//   compte comme absente ; sans bornes de longueur ni références croisées) ;
// - `diagramSchema`, strict, s'applique après la réparation (`repair.ts`).
import { z } from "zod";

export const DIAGRAM_TYPES = ["processus", "organigramme", "flux"] as const;
export const DIAGRAM_ICONS = [
  "personne",
  "equipe",
  "serveur",
  "base",
  "document",
  "mail",
  "telephone",
  "calendrier",
  "alerte",
  "outil",
] as const;

export const DIAGRAM_LIMITS = {
  title: 60,
  groups: 5,
  groupLabel: 32,
  nodes: 20,
  nodeLabel: 48,
  sub: 40,
  person: 24,
  links: 30,
  linkLabel: 20,
  id: 24,
} as const;

const source = z.enum(["croquis", "ajout"]);
const kind = z.enum(["box", "circle", "note"]);
const weight = z.enum(["normal", "fort"]);
const stroke = z.enum(["plein", "pointillé"]);
/** Pointes d'un lien dessiné (issue 990) ; absent : une pointe à l'arrivée. */
const heads = z.enum(["none", "end", "both"]);
const icon = z.enum(DIAGRAM_ICONS);
const direction = z.enum(["droite", "bas"]);

/** Champ facultatif : une valeur hors liste ou `null` compte comme absente. */
function lenient<T extends z.ZodType>(schema: T) {
  return schema.optional().catch(undefined);
}

export const diagramDraftSchema = z.object({
  type: z.enum(DIAGRAM_TYPES),
  title: z.string().catch(""),
  direction: direction.catch("droite"),
  groups: z.array(z.object({ id: z.string(), label: z.string() })).catch([]),
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      sub: lenient(z.string()),
      person: lenient(z.string()),
      group: lenient(z.string()),
      kind: lenient(kind),
      weight: lenient(weight),
      icon: lenient(icon),
      source: source.catch("croquis"),
    }),
  ),
  links: z
    .array(
      z.object({
        from: z.string(),
        to: z.string(),
        label: lenient(z.string()),
        stroke: lenient(stroke),
        heads: lenient(heads),
        source: source.catch("croquis"),
      }),
    )
    .default([]),
});

export type DiagramDraft = z.infer<typeof diagramDraftSchema>;

const L = DIAGRAM_LIMITS;
const id = z
  .string()
  .regex(/^[a-z0-9-]+$/)
  .max(L.id);
const label = (max: number) => z.string().trim().min(1).max(max);

export const diagramSchema = z
  .object({
    type: z.enum(DIAGRAM_TYPES),
    title: z.string().max(L.title),
    direction,
    groups: z.array(z.object({ id, label: label(L.groupLabel) })).max(L.groups),
    nodes: z
      .array(
        z.object({
          id,
          label: label(L.nodeLabel),
          sub: label(L.sub).optional(),
          person: label(L.person).optional(),
          group: id.optional(),
          kind: kind.optional(),
          weight: weight.optional(),
          icon: icon.optional(),
          source,
        }),
      )
      .min(1)
      .max(L.nodes),
    links: z
      .array(
        z.object({
          from: id,
          to: id,
          label: label(L.linkLabel).optional(),
          stroke: stroke.optional(),
          heads: heads.optional(),
          source,
        }),
      )
      .max(L.links),
  })
  .superRefine((diagram, ctx) => {
    const groups = new Set(diagram.groups.map((g) => g.id));
    const nodes = new Set<string>();
    for (const node of diagram.nodes) {
      if (nodes.has(node.id) || groups.has(node.id)) {
        ctx.addIssue({ code: "custom", message: `duplicate id ${node.id}` });
      }
      nodes.add(node.id);
      if (node.group && !groups.has(node.group)) {
        ctx.addIssue({
          code: "custom",
          message: `unknown group ${node.group}`,
        });
      }
    }
    if (groups.size !== diagram.groups.length) {
      ctx.addIssue({ code: "custom", message: "duplicate group id" });
    }
    for (const link of diagram.links) {
      for (const end of [link.from, link.to]) {
        if (!nodes.has(end) && !groups.has(end)) {
          ctx.addIssue({ code: "custom", message: `unknown end ${end}` });
        }
      }
    }
    if (diagram.nodes.filter((n) => n.weight === "fort").length > 1) {
      ctx.addIssue({ code: "custom", message: "more than one strong node" });
    }
  });

export type Diagram = z.infer<typeof diagramSchema>;
export type DiagramType = (typeof DIAGRAM_TYPES)[number];
