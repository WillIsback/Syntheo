// Petit constructeur de scènes fictives pour le banc de la passe « mise au
// propre » (lot 4) : boîtes avec leurs textes, flèches accrochées et leurs
// libellés, textes libres, traits.
import type { SketchElement, SketchInk, SketchScene } from "../../sketch/scene";

type Box = { id: string; x: number; y: number; w: number; h: number };

export function sketch(width: number, height: number) {
  const elements: SketchElement[] = [];
  const boxes = new Map<string, Box>();
  let n = 0;
  const next = (prefix: string) => `${prefix}${++n}`;

  const api = {
    box(
      id: string,
      lines: string[],
      x: number,
      y: number,
      w = 140,
      h = 60,
      opts: { ink?: SketchInk; ellipse?: boolean } = {},
    ) {
      boxes.set(id, { id, x, y, w, h });
      elements.push({
        id,
        type: opts.ellipse ? "ellipse" : "rect",
        ink: opts.ink ?? "green",
        x,
        y,
        w,
        h,
      });
      lines.forEach((text, i) => {
        elements.push({
          id: next("t"),
          type: "text",
          ink: opts.ink ?? "green",
          x: x + 10,
          y: y + 8 + i * 20,
          text,
          in: id,
        });
      });
      return api;
    },
    arrow(from: string, to: string, label?: string, ink: SketchInk = "green") {
      const a = boxes.get(from)!;
      const b = boxes.get(to)!;
      const x1 = a.x + a.w / 2;
      const y1 = a.y + a.h / 2;
      const x2 = b.x + b.w / 2;
      const y2 = b.y + b.h / 2;
      const id = next("f");
      let labelId: string | undefined;
      if (label) {
        labelId = next("t");
        elements.push({
          id: labelId,
          type: "text",
          ink,
          x: (x1 + x2) / 2,
          y: (y1 + y2) / 2 - 12,
          text: label,
        });
      }
      elements.push({
        id,
        type: "arrow",
        ink,
        x1,
        y1,
        x2,
        y2,
        from,
        to,
        ...(labelId ? { label: labelId } : {}),
      });
      return api;
    },
    loose(x1: number, y1: number, x2: number, y2: number) {
      elements.push({
        id: next("f"),
        type: "arrow",
        ink: "green",
        x1,
        y1,
        x2,
        y2,
      });
      return api;
    },
    text(text: string, x: number, y: number, ink: SketchInk = "green") {
      elements.push({ id: next("t"), type: "text", ink, x, y, text });
      return api;
    },
    stroke(points: [number, number][], ink: SketchInk = "green") {
      elements.push({
        id: next("s"),
        type: "stroke",
        ink,
        size: 3,
        points: points.map(([x, y]) => [x, y, 0.5] as [number, number, number]),
      });
      return api;
    },
    done(): SketchScene {
      return { version: 1, width, height, elements };
    },
  };
  return api;
}
