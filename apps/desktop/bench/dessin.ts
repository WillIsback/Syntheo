// Banc bloquant du mode Dessin : la scène fictive du croquis c1, dans les
// deux styles, avec Kalam ou Geist pour le Tableau, en clair et en sombre.
// Chaque rendu est aussi exposé en PNG (`window.__dessinBench`) pour les
// captures.
import "@fontsource-variable/geist";
import "@fontsource-variable/newsreader";
import "@fontsource/kalam/400.css";
import "@fontsource/kalam/700.css";

import { benchScene } from "../src/drawing/diagram/bench-scene";
import { diagramColors, type DiagramMode } from "../src/drawing/diagram/colors";
import { drawScene } from "../src/drawing/diagram/draw-scene";
import type { LabelFont } from "../src/drawing/diagram/paint";
import {
  type DiagramStyle,
  diagramSceneSchema,
} from "../src/drawing/diagram/scene";

const VARIANTS: {
  name: string;
  style: DiagramStyle;
  font: LabelFont;
  mode: DiagramMode;
}[] = [
  { name: "diagramme-clair", style: "diagramme", font: "geist", mode: "light" },
  { name: "diagramme-sombre", style: "diagramme", font: "geist", mode: "dark" },
  {
    name: "tableau-kalam-clair",
    style: "tableau",
    font: "kalam",
    mode: "light",
  },
  {
    name: "tableau-kalam-sombre",
    style: "tableau",
    font: "kalam",
    mode: "dark",
  },
  {
    name: "tableau-geist-clair",
    style: "tableau",
    font: "geist",
    mode: "light",
  },
  {
    name: "tableau-geist-sombre",
    style: "tableau",
    font: "geist",
    mode: "dark",
  },
];

const SCALE = 2;
const labels = {
  kicker: "Schéma · flux",
  legendSketch: "Votre croquis",
  legendAdded: "Complété par Syntheo",
};

async function main() {
  await Promise.all(
    [
      '500 14px "Geist Variable"',
      '600 14px "Geist Variable"',
      '500 22px "Newsreader Variable"',
      "400 16px Kalam",
      "700 16px Kalam",
    ].map((font) => document.fonts.load(font, "éèàçœ’…")),
  );
  const scene = diagramSceneSchema.parse(benchScene);
  const grid = document.getElementById("grid")!;
  const pngs: Record<string, string> = {};
  const timings: Record<string, number> = {};
  for (const variant of VARIANTS) {
    const canvas = document.createElement("canvas");
    canvas.width = scene.width * SCALE;
    canvas.height = scene.height * SCALE;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(SCALE, SCALE);
    const start = performance.now();
    drawScene(ctx, scene, {
      style: variant.style,
      colors: diagramColors("cha", variant.mode),
      labelFont: variant.font,
      labels,
    });
    timings[variant.name] = Math.round((performance.now() - start) * 10) / 10;
    const figure = document.createElement("figure");
    const caption = document.createElement("figcaption");
    caption.textContent = `${variant.name} (${timings[variant.name]} ms)`;
    figure.append(caption, canvas);
    grid.append(figure);
    pngs[variant.name] = canvas.toDataURL("image/png");
  }
  Object.assign(window, { __dessinBench: { pngs, timings, ready: true } });
  // Pour `chromium --headless --dump-dom` : les rendus dans le DOM.
  const out = document.createElement("pre");
  out.id = "bench-out";
  out.hidden = true;
  out.textContent = JSON.stringify({ pngs, timings });
  document.body.append(out);
}

void main();
