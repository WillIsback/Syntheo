// Banc de la mise en page automatique (lot 5 du mode Dessin) : les schémas
// rendus par le modèle au banc du lot 4 (croquis fictifs), mis en page avec
// la mesure réelle des polices, puis dessinés par le moteur du lot 1.
// Chaque rendu est exposé en PNG dans le DOM pour les captures.
import "@fontsource-variable/geist";
import "@fontsource-variable/newsreader";
import "@fontsource/kalam/400.css";
import "@fontsource/kalam/700.css";

import type { PaletteId } from "@syntheo/design-system";

import { diagramColors, type DiagramMode } from "../src/drawing/diagram/colors";
import { drawScene } from "../src/drawing/diagram/draw-scene";
import {
  FONT_GEIST,
  type LabelFont,
  textStyle,
} from "../src/drawing/diagram/paint";
import type { DiagramStyle } from "../src/drawing/diagram/scene";
import { LAYOUT_FIXTURES } from "../src/drawing/layout/fixtures";
import { layoutDiagram } from "../src/drawing/layout/layout";

const SCALE = 2;
const VARIANTS: { style: DiagramStyle; font: LabelFont; mode: DiagramMode }[] =
  [
    { style: "diagramme", font: "geist", mode: "light" },
    { style: "diagramme", font: "geist", mode: "dark" },
  ];
const TABLEAU = new Set(["c1-pilote", "c2-jardin"]);
// Les deux autres palettes, sur un cas chacune.
const PALETTES: Record<string, Variant> = {
  "c8-club": {
    style: "diagramme",
    font: "geist",
    mode: "light",
    palette: "fuji",
  },
  "c5-boulangerie": {
    style: "tableau",
    font: "kalam",
    mode: "dark",
    palette: "enji",
  },
};

function measurer(font: string) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = font;
  return (text: string) => ctx.measureText(text).width;
}

async function main() {
  await Promise.all(
    [
      '500 14px "Geist Variable"',
      '400 13px "Geist Variable"',
      '600 14px "Geist Variable"',
      '500 22px "Newsreader Variable"',
      "400 16px Kalam",
      "400 14px Kalam",
    ].map((font) => document.fonts.load(font, "éèàçœ’…")),
  );
  const grid = document.getElementById("grid")!;
  const pngs: Record<string, string> = {};
  const timings: Record<string, { layout: number; draw: number }> = {};
  for (const [id, diagram] of Object.entries(LAYOUT_FIXTURES)) {
    const variants: Variant[] = [
      ...VARIANTS,
      ...(TABLEAU.has(id)
        ? [
            {
              style: "tableau" as const,
              font: "kalam" as const,
              mode: "light" as const,
            },
          ]
        : []),
      ...(PALETTES[id] ? [PALETTES[id]] : []),
    ];
    for (const variant of variants) {
      const text = textStyle(
        variant.style === "tableau" ? variant.font : "geist",
      );
      const t0 = performance.now();
      const scene = await layoutDiagram(diagram, {
        measureLabel: measurer(
          `${text.labelWeight} ${text.labelSize}px ${text.labelFont}`,
        ),
        measureSub: measurer(`400 ${text.subSize}px ${text.subFont}`),
        measureLink: measurer(`400 12px ${FONT_GEIST}`),
        text,
      });
      const t1 = performance.now();
      const canvas = document.createElement("canvas");
      canvas.width = scene.width * SCALE;
      canvas.height = scene.height * SCALE;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(SCALE, SCALE);
      drawScene(ctx, scene, {
        style: variant.style,
        colors: diagramColors(variant.palette ?? "cha", variant.mode),
        labelFont: variant.font,
        labels: {
          kicker: `Schéma · ${diagram.type}`,
          legendSketch: "Votre croquis",
          legendAdded: "Complété par Syntheo",
        },
      });
      const t2 = performance.now();
      const name = `${id}-${variant.style}-${variant.mode}${variant.palette ? `-${variant.palette}` : ""}`;
      timings[name] = {
        layout: Math.round((t1 - t0) * 10) / 10,
        draw: Math.round((t2 - t1) * 10) / 10,
      };
      const figure = document.createElement("figure");
      const caption = document.createElement("figcaption");
      caption.textContent = `${name} (${timings[name].layout} + ${timings[name].draw} ms)`;
      figure.append(caption, canvas);
      grid.append(figure);
      pngs[name] = canvas.toDataURL("image/png");
    }
  }
  const out = document.createElement("pre");
  out.id = "bench-out";
  out.hidden = true;
  out.textContent = JSON.stringify({ pngs, timings });
  document.body.append(out);
}

void main();
