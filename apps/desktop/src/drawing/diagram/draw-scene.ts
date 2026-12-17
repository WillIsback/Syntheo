// Dessin d'un schéma mis au propre (mode Dessin, issue 758) : un seul moteur
// Canvas 2D, deux styles. Il ne connaît pas le DOM : il dessine sur le
// contexte qu'on lui donne, à l'écran comme hors écran pour le PNG.

import type { DiagramColors } from "./colors";
import {
  type DiagramLabels,
  drawHeader,
  drawLegend,
  type LabelFont,
  textStyle,
} from "./paint";
import { type DiagramScene, type DiagramStyle, provenanceOf } from "./scene";
import {
  drawGroupDiagramme,
  drawLinkDiagramme,
  drawNodeDiagramme,
} from "./skin-diagramme";
import {
  drawGroupTableau,
  drawLinkTableau,
  drawNodeTableau,
} from "./skin-tableau";

export type DrawOptions = {
  style: DiagramStyle;
  colors: DiagramColors;
  /** Police des libellés du style Tableau ; le style Diagramme reste en Geist. */
  labelFont: LabelFont;
  labels: DiagramLabels;
  /** Fond peint sous le schéma ; celui de la palette par défaut. */
  background?: string;
};

export function drawScene(
  ctx: CanvasRenderingContext2D,
  scene: DiagramScene,
  options: DrawOptions,
) {
  const { style, colors, labels } = options;
  const text = textStyle(style === "tableau" ? options.labelFont : "geist");

  ctx.save();
  ctx.fillStyle = options.background ?? colors.set.background;
  ctx.fillRect(0, 0, scene.width, scene.height);
  ctx.restore();

  drawHeader(ctx, scene.title, labels, colors);

  for (const group of scene.groups) {
    const box = scene.el[group.id];
    if (!box) continue;
    if (style === "tableau") {
      drawGroupTableau(ctx, group.label, group.origin, box, colors, text);
    } else {
      drawGroupDiagramme(ctx, group.label, group.origin, box, colors);
    }
  }

  scene.links.forEach((link, i) => {
    if (style === "tableau") {
      drawLinkTableau(ctx, link, colors, scene, text, 1000 + i * 7);
    } else {
      drawLinkDiagramme(ctx, link, colors, scene);
    }
  });

  for (const node of scene.nodes) {
    const box = scene.el[node.id];
    if (!box) continue;
    if (style === "tableau") drawNodeTableau(ctx, node, box, colors, text);
    else drawNodeDiagramme(ctx, node, box, colors, text);
  }

  const provenance = provenanceOf(scene);
  if (provenance.croquis && provenance.ajout) {
    drawLegend(ctx, scene.height, labels, colors);
  }
}
