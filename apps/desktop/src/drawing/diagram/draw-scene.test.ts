import { beforeAll, describe, expect, it } from "vitest";

import { DIAGRAM_ICON_DATA } from "@syntheo/ui/lib/diagram-icons";

import { benchScene } from "./bench-scene";
import { diagramColors } from "./colors";
import { drawScene } from "./draw-scene";
import { parseDiagramScene, type DiagramScene } from "./scene";

type TextCall = { text: string; fill: string; font: string; x: number };

// Contexte 2D factice : enregistre les textes écrits (avec leur couleur et
// leur police) et le nombre de chemins remplis ou tracés.
function recorder() {
  const texts: TextCall[] = [];
  const counters = { fills: 0, strokes: 0, pencils: 0 };
  const state = {
    fillStyle: "" as string,
    strokeStyle: "" as string,
    font: "",
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
    lineCap: "butt",
    lineJoin: "miter",
  };
  const stack: (typeof state)[] = [];
  const ctx = {
    ...state,
    save() {
      stack.push({ ...state, ...pick(ctx) });
    },
    restore() {
      Object.assign(ctx, stack.pop());
    },
    setLineDash() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    arc() {},
    ellipse() {},
    roundRect() {},
    rect() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    fillRect() {
      counters.fills++;
    },
    fill(path?: { pencil?: boolean }) {
      counters.fills++;
      if (path?.pencil) counters.pencils++;
    },
    stroke() {
      counters.strokes++;
    },
    strokeText() {},
    fillText(text: string, x: number) {
      texts.push({ text, fill: String(ctx.fillStyle), font: ctx.font, x });
    },
    measureText(text: string) {
      return { width: text.length * 7 } as TextMetrics;
    },
  };
  function pick(c: typeof ctx) {
    const { fillStyle, strokeStyle, font, lineWidth, globalAlpha } = c;
    return { fillStyle, strokeStyle, font, lineWidth, globalAlpha };
  }
  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    texts,
    counters,
  };
}

const createdPaths: string[] = [];

beforeAll(() => {
  // jsdom n'a pas Path2D ; le crayon de provenance est repérable, et chaque
  // tracé est gardé pour vérifier le déterminisme.
  globalThis.Path2D = class {
    pencil: boolean;
    constructor(d?: string) {
      this.pencil = typeof d === "string" && d.startsWith("M0 9");
      createdPaths.push(String(d));
    }
  } as unknown as typeof Path2D;
});

const scene = parseDiagramScene(benchScene).data as DiagramScene;
const colors = diagramColors("cha", "light");
const labels = {
  kicker: "Schéma",
  legendSketch: "Votre croquis",
  legendAdded: "Complété par Syntheo",
};

describe.each(["diagramme", "tableau"] as const)(
  "drawScene, style %s",
  (style) => {
    it("écrit le titre et chaque libellé", () => {
      const { ctx, texts } = recorder();
      drawScene(ctx, scene, { style, colors, labelFont: "geist", labels });
      const written = texts.map((t) => t.text).join(" ");
      expect(written).toContain("Circuit du pilote");
      for (const label of ["Postes testeurs", "Transcription", "Capacité ?"]) {
        expect(written).toContain(label);
      }
    });

    it("n'écrit jamais un texte dans une couleur de catégorie", () => {
      const { ctx, texts } = recorder();
      drawScene(ctx, scene, { style, colors, labelFont: "geist", labels });
      const toneStrokes = colors.tones.map((t) => t.stroke);
      const allowedInk = colors.userInk;
      for (const call of texts) {
        if (call.fill === allowedInk) continue;
        expect(toneStrokes).not.toContain(call.fill);
      }
    });

    it("écrit à l'encre de l'utilisateur ce qui vient du croquis", () => {
      const { ctx, texts } = recorder();
      drawScene(ctx, scene, { style, colors, labelFont: "geist", labels });
      const postes = texts.find((t) => t.text === "Postes testeurs");
      const ajout = texts.find((t) => t.text.startsWith("Relecture"));
      expect(postes?.fill).toBe(colors.userInk);
      expect(ajout?.fill).toBe(colors.set.foreground);
    });

    it("affiche la légende de provenance seulement si les deux sont présentes", () => {
      const both = recorder();
      drawScene(both.ctx, scene, { style, colors, labelFont: "geist", labels });
      expect(both.texts.some((t) => t.text === "Complété par Syntheo")).toBe(
        true,
      );

      const onlySketch = {
        ...scene,
        nodes: scene.nodes.map((n) => ({ ...n, origin: "croquis" as const })),
        links: scene.links.map((l) => ({ ...l, origin: "croquis" as const })),
      };
      const one = recorder();
      drawScene(one.ctx, onlySketch, {
        style,
        colors,
        labelFont: "geist",
        labels,
      });
      expect(one.texts.some((t) => t.text === "Complété par Syntheo")).toBe(
        false,
      );
    });

    // Décision de William (test de la 0.10.0-10) : plus aucun crayon, ni
    // sur les nœuds ni dans la légende ; il suggérait une édition.
    // Issue 990 : le schéma respecte les pointes des liens.
    it("peint les pointes des liens : aucune, une, deux", () => {
      const strokes = (heads?: "none" | "both") => {
        const { ctx, counters } = recorder();
        const withHeads = {
          ...scene,
          nodes: scene.nodes.map((n) => ({ ...n, kind: "box" as const })),
          links: scene.links.map((l) => (heads ? { ...l, heads } : l)),
        } as DiagramScene;
        drawScene(ctx, withHeads, {
          style,
          colors,
          labelFont: "geist",
          labels,
        });
        return counters.strokes;
      };
      const base = strokes();
      expect(strokes("none")).toBeLessThan(base);
      expect(strokes("both")).toBeGreaterThan(base);
    });

    it("ne pose aucun crayon", () => {
      const { ctx, counters } = recorder();
      drawScene(ctx, scene, { style, colors, labelFont: "geist", labels });
      expect(scene.nodes.some((n) => n.origin === "croquis")).toBe(true);
      expect(counters.pencils).toBe(0);
    });
  },
);

describe("drawScene, police des libellés", () => {
  it("écrit les libellés du style Tableau en Kalam quand elle est choisie", () => {
    const { ctx, texts } = recorder();
    drawScene(ctx, scene, {
      style: "tableau",
      colors,
      labelFont: "kalam",
      labels,
    });
    expect(texts.find((t) => t.text === "Postes testeurs")?.font).toContain(
      "Kalam",
    );
    // L'habillage reste dans les polices de la charte.
    expect(texts.find((t) => t.text === "Circuit du pilote")?.font).toContain(
      "Newsreader",
    );
  });

  it("garde Geist pour le style Diagramme, même si Kalam est demandée", () => {
    const { ctx, texts } = recorder();
    drawScene(ctx, scene, {
      style: "diagramme",
      colors,
      labelFont: "kalam",
      labels,
    });
    expect(texts.find((t) => t.text === "Postes testeurs")?.font).toContain(
      "Geist",
    );
  });
});

describe("drawScene, déterminisme du style Tableau", () => {
  it("donne les mêmes tracés à chaque rendu (graines)", () => {
    const render = () => {
      createdPaths.length = 0;
      drawScene(recorder().ctx, scene, {
        style: "tableau",
        colors,
        labelFont: "geist",
        labels,
      });
      return [...createdPaths];
    };
    const first = render();
    expect(first.length).toBeGreaterThan(10);
    expect(render()).toEqual(first);
  });
});

describe.each(["diagramme", "tableau"] as const)(
  "drawScene, icônes (%s)",
  (style) => {
    const withIcon = parseDiagramScene({
      ...benchScene,
      nodes: benchScene.nodes.map((n) =>
        n.id === "postes" ? { ...n, icon: "personne" } : n,
      ),
    }).data as DiagramScene;

    it("dessine l'icône du nœud et décale son libellé", () => {
      createdPaths.length = 0;
      const plain = recorder();
      drawScene(plain.ctx, scene, {
        style,
        colors,
        labelFont: "geist",
        labels,
      });
      const before = plain.texts.find((t) => t.text === "Postes testeurs")!.x;
      expect(createdPaths).not.toContain(DIAGRAM_ICON_DATA.personne[0]![1].d);

      const iconic = recorder();
      drawScene(iconic.ctx, withIcon, {
        style,
        colors,
        labelFont: "geist",
        labels,
      });
      expect(createdPaths).toContain(DIAGRAM_ICON_DATA.personne[0]![1].d);
      const after = iconic.texts.find((t) => t.text.startsWith("Postes"))!.x;
      expect(after).toBe(before + 22);
    });
  },
);
