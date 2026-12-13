// Scène d'un croquis du mode Dessin (issue 755) : ce que l'utilisateur trace,
// structuré. Elle est enregistrée à côté du PNG (`dessin-<uuid>.scene.json`)
// et relue à la réédition, puis à la synthèse. Les liens (`in`, `from`, `to`,
// `label`) sont calculés au tracé par `structure.ts`.
import { z } from "zod";

export const MAX_SKETCH_ELEMENTS = 2000;
export const MAX_STROKE_POINTS = 5000;
export const MAX_SKETCH_SIDE = 4000;

export const SKETCH_INKS = ["green", "black", "red", "ochre"] as const;
export type SketchInk = (typeof SKETCH_INKS)[number];

const coord = z.number().finite().min(-MAX_SKETCH_SIDE).max(MAX_SKETCH_SIDE);
const side = z.number().finite().min(0).max(MAX_SKETCH_SIDE);
const id = z.string().min(1).max(32);
const base = {
  id,
  ink: z.enum(SKETCH_INKS),
  /**
   * Ajout du modèle reporté dans le croquis à « Modifier le croquis » (QA
   * 0.10.0-5, option A) : tracé en pointillé, relu comme un ajout.
   */
  origin: z.literal("ajout").optional(),
};

const box = { ...base, x: coord, y: coord, w: side, h: side };

const rect = z.object({ type: z.literal("rect"), ...box });
const ellipse = z.object({ type: z.literal("ellipse"), ...box });
/** Pointes d'une flèche : aucune (simple trait), à l'arrivée, aux deux bouts. */
export const ARROW_HEADS = ["none", "end", "both"] as const;
export type ArrowHeads = (typeof ARROW_HEADS)[number];

const arrow = z.object({
  type: z.literal("arrow"),
  ...base,
  x1: coord,
  y1: coord,
  x2: coord,
  y2: coord,
  from: id.optional(),
  to: id.optional(),
  label: id.optional(),
  /** Pointes (issue 990) : absent vaut « end », une pointe à l'arrivée. */
  heads: z.enum(ARROW_HEADS).optional(),
});
const text = z.object({
  type: z.literal("text"),
  ...base,
  x: coord,
  y: coord,
  w: side.optional(),
  h: side.optional(),
  text: z.string().max(200),
  in: id.optional(),
});
const stroke = z.object({
  type: z.literal("stroke"),
  ...base,
  size: z.number().finite().min(0.5).max(40),
  points: z
    .array(z.tuple([coord, coord, z.number().min(0).max(1)]))
    .min(1)
    .max(MAX_STROKE_POINTS),
});

export const sketchElementSchema = z.discriminatedUnion("type", [
  rect,
  ellipse,
  arrow,
  text,
  stroke,
]);

export const sketchSceneSchema = z
  .object({
    version: z.literal(1),
    width: side,
    height: side,
    elements: z.array(sketchElementSchema).max(MAX_SKETCH_ELEMENTS),
    /** Ajouts du modèle que l'utilisateur a supprimés : ils ne reviennent pas. */
    declined: z.array(z.string().max(200)).max(50).optional(),
  })
  .superRefine((scene, ctx) => {
    const ids = new Set<string>();
    for (const element of scene.elements) {
      if (ids.has(element.id)) {
        ctx.addIssue({
          code: "custom",
          message: `identifiant en double : ${element.id}`,
        });
      }
      ids.add(element.id);
    }
    const shapes = new Set(
      scene.elements
        .filter((e) => e.type === "rect" || e.type === "ellipse")
        .map((e) => e.id),
    );
    const texts = new Set(
      scene.elements.filter((e) => e.type === "text").map((e) => e.id),
    );
    for (const element of scene.elements) {
      const refs: [string | undefined, Set<string>][] =
        element.type === "text"
          ? [[element.in, shapes]]
          : element.type === "arrow"
            ? [
                [element.from, shapes],
                [element.to, shapes],
                [element.label, texts],
              ]
            : [];
      for (const [ref, known] of refs) {
        if (ref !== undefined && !known.has(ref)) {
          ctx.addIssue({
            code: "custom",
            message: `${element.id} vise ${ref}, absent`,
          });
        }
      }
    }
  });

export type SketchScene = z.infer<typeof sketchSceneSchema>;
export type SketchSceneInput = z.input<typeof sketchSceneSchema>;
export type SketchElement = z.infer<typeof sketchElementSchema>;
export type SketchShape = Extract<SketchElement, { type: "rect" | "ellipse" }>;

export function parseSketchScene(value: unknown) {
  return sketchSceneSchema.safeParse(value);
}

export function emptySketchScene(width: number, height: number): SketchScene {
  return { version: 1, width, height, elements: [] };
}
