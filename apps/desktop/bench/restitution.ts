// Banc 12c (issue 971, demande de William) : pour juger la restitution, chaque
// résultat du banc réel (`?results=<chemin absolu du JSON>`) est dessiné par
// le vrai moteur (mise en page puis rendu), à côté du croquis d'origine
// (`?sketches=<dossier des PNG>`). `&case=` limite à un cas, `&run=` à un
// essai. Fichiers hors du dépôt : SYNTHEO_BENCH_FS dans vite.bench.config.ts.
import "@fontsource-variable/geist";
import "@fontsource-variable/newsreader";

import type { Diagram } from "../src/drawing/describe/diagram-schema";
import { diagramColors } from "../src/drawing/diagram/colors";
import { drawScene } from "../src/drawing/diagram/draw-scene";
import { FONT_GEIST, textStyle } from "../src/drawing/diagram/paint";
import { layoutDiagram } from "../src/drawing/layout/layout";
import { benchFileUrl } from "./fs-url";

const SCALE = 2;

function measurer(font: string) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = font;
  return (text: string) => ctx.measureText(text).width;
}

async function main() {
  const params = new URLSearchParams(location.search);
  const results = params.get("results");
  const sketches = params.get("sketches");
  if (!results) throw new Error("?results= is required");
  // Chemins vérifiés avant toute lecture (CodeQL).
  const resultsUrl = benchFileUrl(results, ".json", location.origin);
  if (!resultsUrl) throw new Error("?results= must be an absolute .json path");
  if (sketches && !benchFileUrl(sketches, "", location.origin)) {
    throw new Error("?sketches= must be an absolute folder path");
  }
  await Promise.all(
    [
      '500 14px "Geist Variable"',
      '400 13px "Geist Variable"',
      '600 14px "Geist Variable"',
      '500 22px "Newsreader Variable"',
    ].map((font) => document.fonts.load(font, "éèàçœ’…")),
  );
  const rows = (await (await fetch(resultsUrl)).json()) as {
    case: string;
    run: number;
    diagram: Diagram | null;
  }[];
  const grid = document.getElementById("grid")!;
  const text = textStyle("geist");
  for (const row of rows) {
    if (params.get("case") && row.case !== params.get("case")) continue;
    if (params.get("run") && String(row.run) !== params.get("run")) continue;
    const section = document.createElement("section");
    const title = document.createElement("h2");
    title.textContent = `${row.case} · essai ${row.run} · ${row.diagram?.type ?? "aucun schéma"}`;
    section.append(title);
    const sketch =
      sketches && /^[\w.-]+$/.test(row.case)
        ? benchFileUrl(`${sketches}/${row.case}.png`, ".png", location.origin)
        : null;
    if (sketch) {
      const img = document.createElement("img");
      img.src = sketch.href;
      section.append(img);
    }
    if (row.diagram) {
      const scene = await layoutDiagram(row.diagram, {
        measureLabel: measurer(
          `${text.labelWeight} ${text.labelSize}px ${text.labelFont}`,
        ),
        measureSub: measurer(`400 ${text.subSize}px ${text.subFont}`),
        measureLink: measurer(`400 12px ${FONT_GEIST}`),
        text,
      });
      const canvas = document.createElement("canvas");
      canvas.width = scene.width * SCALE;
      canvas.height = scene.height * SCALE;
      const ctx = canvas.getContext("2d")!;
      ctx.scale(SCALE, SCALE);
      drawScene(ctx, scene, {
        style: "diagramme",
        colors: diagramColors("cha", "light"),
        labelFont: "geist",
        labels: {
          kicker: `Schéma · ${row.diagram.type}`,
          legendSketch: "Votre croquis",
          legendAdded: "Complété par Syntheo",
        },
      });
      section.append(canvas);
    }
    grid.append(section);
  }
  document.body.dataset.ready = "1";
}

void main();
