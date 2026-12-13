// Croquis du banc en SVG (spec Dessin § 12.3, banc 12c) : même dessin que
// l'export PNG de l'application (exportSketchPng), sans canvas, pour que le
// banc joigne l'image au modèle depuis Node. Le PNG est tiré du SVG hors du
// dépôt (rsvg-convert), puis lu par le banc.
import { inkColor, SKETCH_PAPER } from "../../sketch/ink";
import type { SketchScene } from "../../sketch/scene";

const SHAPE_WIDTH = 2;

function escape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function arrowHead(x1: number, y1: number, x2: number, y2: number): string {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  return [-1, 1]
    .map((side) => {
      const x = x2 - 12 * Math.cos(angle + side * 0.5);
      const y = y2 - 12 * Math.sin(angle + side * 0.5);
      return `M${x2} ${y2}L${x} ${y}`;
    })
    .join("");
}

export function sketchToSvg(scene: SketchScene): string {
  const body = scene.elements.map((element) => {
    const color = inkColor(element.ink, "light");
    const line = `fill="none" stroke="${color}" stroke-width="${SHAPE_WIDTH}" stroke-linecap="round" stroke-linejoin="round"${element.origin === "ajout" ? ' stroke-dasharray="6 5"' : ""}`;
    switch (element.type) {
      case "rect":
        return `<rect x="${element.x}" y="${element.y}" width="${element.w}" height="${element.h}" rx="6" ${line}/>`;
      case "ellipse":
        return `<ellipse cx="${element.x + element.w / 2}" cy="${element.y + element.h / 2}" rx="${element.w / 2}" ry="${element.h / 2}" ${line}/>`;
      case "arrow":
        return `<path d="M${element.x1} ${element.y1}L${element.x2} ${element.y2}${arrowHead(element.x1, element.y1, element.x2, element.y2)}" ${line}/>`;
      case "text":
        // fillText écrit une seule ligne : un saut de ligne devient espace.
        return `<text x="${element.x}" y="${element.y + 2}" dominant-baseline="hanging" font-family="Geist, sans-serif" font-size="16" fill="${color}">${escape(element.text.replace(/\s*\n\s*/g, " "))}</text>`;
      case "stroke":
        return `<polyline points="${element.points.map((p) => `${p[0]},${p[1]}`).join(" ")}" fill="none" stroke="${color}" stroke-width="${element.size}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}">`,
    `<rect width="100%" height="100%" fill="${SKETCH_PAPER}"/>`,
    ...body,
    "</svg>",
  ].join("\n");
}
