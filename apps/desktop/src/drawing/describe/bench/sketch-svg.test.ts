import { describe, expect, it } from "vitest";

import { sketchToSvg } from "./sketch-svg";

describe("croquis du banc en SVG", () => {
  it("dessine boîtes, flèches et textes, texte échappé, fond papier", () => {
    const svg = sketchToSvg({
      version: 1,
      width: 300,
      height: 120,
      elements: [
        { id: "a", type: "rect", ink: "green", x: 10, y: 10, w: 80, h: 40 },
        {
          id: "t",
          type: "text",
          ink: "black",
          x: 14,
          y: 20,
          text: "R&D\nSiège",
          in: "a",
        },
        {
          id: "f",
          type: "arrow",
          ink: "green",
          x1: 90,
          y1: 30,
          x2: 200,
          y2: 30,
        },
      ],
    } as never);
    expect(svg).toMatch(/^<svg [^>]*width="300" height="120"/);
    expect(svg).toContain('<rect x="10" y="10" width="80" height="40" rx="6"');
    expect(svg).toContain(">R&amp;D Siège</text>");
    expect(svg).toContain("M90 30L200 30");
    expect(svg.match(/<rect /g)).toHaveLength(2);
  });
});
