// Schéma mis au propre dans la synthèse (spec § 3.2) : deux pièces jointes de
// la séance, `schema-<uuid>.scene.json` (couche 1 du modèle et scène mise en
// page) et `schema-<uuid>.png`, rendu par Syntheo en thème clair, ×2. Le PNG
// sert au copier, aux exports, au PDF et de repli ; l'écran redessine la
// scène en direct. Changer de style ou de type refait une scène et un PNG à
// partir de la même couche 1, sans rappeler le modèle.
import { z } from "zod";

import type { PaletteId } from "@syntheo/design-system";

import {
  type Diagram,
  type DiagramType,
  diagramSchema,
} from "../describe/diagram-schema";
import { diagramColors } from "../diagram/colors";
import { drawScene } from "../diagram/draw-scene";
import { sceneEditsSchema } from "../diagram/edit-scene";
import {
  type DiagramLabels,
  type LabelFont,
  linkLabelFont,
  textStyle,
} from "../diagram/paint";
import {
  type DiagramScene,
  type DiagramStyle,
  diagramSceneSchema,
} from "../diagram/scene";
import { type DrawingStoreDeps, digest } from "../frame/store";
import type { LayoutOptions } from "../layout/common";
import { layoutDiagram } from "../layout/layout";

export const diagramFileSchema = z.object({
  version: z.literal(1),
  model: diagramSchema,
  scene: diagramSceneSchema,
  /**
   * Style et police de la mise en page : l'écran dessine le schéma comme
   * son PNG ; un autre style passe par une nouvelle mise en page (menu).
   */
  look: z.object({
    style: z.enum(["diagramme", "tableau"]),
    labelFont: z.enum(["kalam", "geist"]),
    /** Largeur du croquis agrandi (issue 989) ; absent : la largeur d'usage. */
    width: z.number().positive().max(4000).optional(),
  }),
  /** Retouches à la main (issue 983) ; absent : aucune. */
  edits: sceneEditsSchema.optional(),
});

export type DiagramFile = z.infer<typeof diagramFileSchema>;

/** Rendu du PNG : ×2, comme le croquis (spec § 5). */
export const DIAGRAM_PNG_SCALE = 2;

export type DiagramLook = {
  /** Style forcé pour ce schéma ; `null` : la préférence. */
  forced: DiagramStyle | null;
  /** Style dessiné (forcé, sinon la préférence). */
  style: DiagramStyle;
  labelFont: LabelFont;
  /** Largeur de mise en page (croquis agrandi, issue 989). */
  width?: number;
};

const FONTS_TO_LOAD = [
  '500 14px "Geist Variable"',
  '400 13px "Geist Variable"',
  '600 14px "Geist Variable"',
  '400 12px "Geist Variable"',
  '500 22px "Newsreader Variable"',
  "400 16px Kalam",
  "400 14px Kalam",
];

/** Polices du moteur chargées avant de mesurer ou de dessiner. */
export async function loadDiagramFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  await Promise.all(
    FONTS_TO_LOAD.map((font) =>
      document.fonts.load(font, "éèàçœ’…").catch(() => []),
    ),
  );
}

function measurer(font: string) {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return (text: string) => text.length * 7.5;
  ctx.font = font;
  return (text: string) => ctx.measureText(text).width;
}

/**
 * Scène d'un schéma : la couche 1 mise en page au type demandé (celui du
 * modèle par défaut), avec la mesure de la police du style dessiné.
 */
export async function buildDiagramScene(
  model: Diagram,
  look: DiagramLook,
  type: DiagramType = model.type,
): Promise<DiagramScene> {
  await loadDiagramFonts();
  const scene = await layoutDiagram({ ...model, type }, layoutOptionsFor(look));
  return { ...scene, style: look.forced };
}

/** Mesures du style dessiné (polices chargées par l'appelant). */
export function layoutOptionsFor(
  look: Pick<DiagramLook, "style" | "labelFont" | "width">,
): LayoutOptions {
  const text = textStyle(look.style === "tableau" ? look.labelFont : "geist");
  return {
    measureLabel: measurer(
      `${text.labelWeight} ${text.labelSize}px ${text.labelFont}`,
    ),
    measureSub: measurer(`400 ${text.subSize}px ${text.subFont}`),
    measureLink: measurer(
      linkLabelFont(look.style === "tableau" ? "tableau" : "diagramme", text),
    ),
    text,
    ...(look.width ? { width: look.width } : {}),
  };
}

/**
 * PNG du schéma, thème clair de la palette active (décision 9.3), sur fond
 * blanc quel que soit le thème (décision de William, QA de la 0.10.0-3) :
 * copié, enregistré en PNG ou en JPEG, il se pose sur une page blanche.
 */
const PNG_BACKGROUND = "#ffffff";

export async function renderDiagramPng(
  scene: DiagramScene,
  look: DiagramLook,
  palette: PaletteId,
  labels: DiagramLabels,
): Promise<Uint8Array> {
  await loadDiagramFonts();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(scene.width * DIAGRAM_PNG_SCALE);
  canvas.height = Math.round(scene.height * DIAGRAM_PNG_SCALE);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas 2d indisponible");
  ctx.scale(DIAGRAM_PNG_SCALE, DIAGRAM_PNG_SCALE);
  drawScene(ctx, scene, {
    style: look.style,
    colors: diagramColors(palette, "light"),
    labelFont: look.labelFont,
    labels,
    background: PNG_BACKGROUND,
  });
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("PNG du schéma non produit");
  return new Uint8Array(await blob.arrayBuffer());
}

export type SavedDiagram = {
  /** PNG du schéma : `attachmentId` du nœud image. */
  attachmentId: string;
  diagramSceneId: string;
  src: string;
};

/** Enregistre la scène puis le PNG ; un échec retire ce qui a été écrit. */
export async function saveDiagram(
  deps: DrawingStoreDeps,
  sessionId: string,
  input: { file: DiagramFile; png: Uint8Array },
): Promise<SavedDiagram> {
  const base = `schema-${deps.uuid()}`;
  const files = [
    {
      filename: `${base}.scene.json`,
      data: new TextEncoder().encode(JSON.stringify(input.file)),
      contentType: "application/json",
    },
    { filename: `${base}.png`, data: input.png, contentType: "image/png" },
  ];
  const saved: { attachmentId: string; path: string }[] = [];
  try {
    for (const file of files) {
      const result = await deps.save(sessionId, file.data, file.filename);
      saved.push(result);
      await deps.catalog({
        sessionId,
        attachmentId: result.attachmentId,
        filename: file.filename,
        contentType: file.contentType,
        sizeBytes: file.data.byteLength,
        sha256: await digest(deps, file.data),
      });
    }
  } catch (error) {
    await Promise.all(
      saved.map((file) =>
        deps.remove(sessionId, file.attachmentId).catch(() => undefined),
      ),
    );
    throw error;
  }
  const [sceneFile, png] = saved as [(typeof saved)[0], (typeof saved)[0]];
  return {
    attachmentId: png.attachmentId,
    diagramSceneId: sceneFile.attachmentId,
    src: deps.toSrc(png.path),
  };
}

/** Fichier d'un schéma ; `null` s'il manque ou est illisible. */
export async function loadDiagramFile(
  deps: Pick<DrawingStoreDeps, "read">,
  sessionId: string,
  sceneId: string,
): Promise<DiagramFile | null> {
  try {
    const bytes = await deps.read(sessionId, sceneId);
    const parsed = diagramFileSchema.safeParse(
      JSON.parse(new TextDecoder().decode(bytes)),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
