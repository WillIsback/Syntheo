import { describe, expect, it } from "vitest";

import type { SketchElement, SketchScene } from "../sketch/scene";
import type { Diagram } from "./diagram-schema";
import { diagramSchema } from "./diagram-schema";
import { fitDiagramToSketch } from "./sketch-fit";

// Retour de William (alpha 0.10.0-1, issue 963) : des boîtes dessinées dans
// un cadre (« USA » autour de trois boîtes) sortaient de leur groupe dans le
// schéma. La contenance du croquis est reportée sur le schéma, quoi qu'ait
// répondu le modèle.

const rect = (id: string, x: number, y: number, w: number, h: number) =>
  ({ id, type: "rect", ink: "green", x, y, w, h }) as const;
const text = (id: string, value: string, x: number, y: number, inId: string) =>
  ({ id, type: "text", ink: "green", x, y, text: value, in: inId }) as const;

function scene(elements: SketchElement[]): SketchScene {
  return { version: 1, width: 680, height: 400, elements };
}

const sketch = scene([
  rect("usa", 10, 10, 640, 160),
  text("t-usa", "USA", 20, 14, "usa"),
  rect("musk", 30, 50, 100, 60),
  text("t-musk", "Musk", 50, 70, "musk"),
  rect("oa", 250, 50, 110, 80),
  text("t-oa1", "OpenAI", 260, 60, "oa"),
  text("t-oa2", "Anthropic", 260, 90, "oa"),
  rect("fr", 450, 50, 120, 70),
  text("t-fr", "Frontier", 470, 70, "fr"),
  rect("eu", 10, 200, 640, 90),
  text("t-eu", "EUROP", 20, 204, "eu"),
  rect("mi", 100, 240, 80, 30),
  text("t-mi", "Mistral", 105, 245, "mi"),
]);

function diagram(partial: Partial<Diagram>): Diagram {
  return {
    type: "flux",
    title: "",
    direction: "droite",
    groups: [],
    nodes: [],
    links: [],
    ...partial,
  };
}

const node = (id: string, label: string, extra: object = {}) => ({
  id,
  label,
  source: "croquis" as const,
  ...extra,
});

describe("contenance du croquis reportée sur le schéma", () => {
  it("range dans leur groupe les nœuds dessinés dans un cadre", () => {
    const result = fitDiagramToSketch(
      diagram({
        groups: [
          { id: "usa", label: "USA" },
          { id: "europ", label: "EUROP" },
        ],
        nodes: [
          node("musk", "Musk"),
          node("labs", "OpenAI, Anthropic"),
          node("frontier", "Frontier"),
          node("mistral", "Mistral"),
        ],
        links: [
          { from: "musk", to: "labs", source: "croquis" },
          { from: "labs", to: "frontier", source: "croquis" },
        ],
      }),
      sketch,
    );

    const groupOf = Object.fromEntries(
      result.nodes.map((n) => [n.id, n.group]),
    );
    expect(groupOf).toEqual({
      musk: "usa",
      labs: "usa",
      frontier: "usa",
      mistral: "europ",
    });
    expect(diagramSchema.safeParse(result).success).toBe(true);
  });

  it("fait un groupe d'un cadre que le modèle a rendu en nœud", () => {
    const result = fitDiagramToSketch(
      diagram({
        nodes: [
          node("usa", "USA"),
          node("musk", "Musk"),
          node("mistral", "Mistral"),
        ],
        links: [{ from: "musk", to: "usa", source: "croquis" }],
      }),
      sketch,
    );

    expect(result.groups.map((g) => g.label)).toEqual(["USA", "EUROP"]);
    expect(result.nodes.map((n) => n.label)).toEqual(["Musk", "Mistral"]);
    const usa = result.groups[0]!.id;
    expect(result.nodes[0]!.group).toBe(usa);
    expect(result.links).toEqual([
      { from: "musk", to: usa, source: "croquis" },
    ]);
    expect(diagramSchema.safeParse(result).success).toBe(true);
  });

  it("garde le groupe choisi par le modèle et ne touche pas un croquis sans cadre", () => {
    const flat = scene([
      rect("a", 10, 10, 100, 60),
      text("t-a", "Musk", 20, 20, "a"),
    ]);
    const input = diagram({ nodes: [node("musk", "Musk")] });
    expect(fitDiagramToSketch(input, flat)).toEqual(input);
  });

  // Retour de William (alpha 0.10.0-1) : la passe ajoutait des boîtes tirées
  // de la transcription. Elle complète le dessin sans nouvelle boîte.
  it("retire un nœud ajouté qui n'est pas dessiné, avec ses liens", () => {
    const result = fitDiagramToSketch(
      diagram({
        groups: [{ id: "usa", label: "USA" }],
        nodes: [
          node("musk", "Musk"),
          node("frontier", "Frontier"),
          node("rapport", "Rapport commission", { source: "ajout" }),
        ],
        links: [
          { from: "musk", to: "frontier", source: "ajout" },
          { from: "rapport", to: "frontier", source: "ajout" },
        ],
      }),
      sketch,
    );
    expect(result.nodes.map((n) => n.id)).toEqual(["musk", "frontier"]);
    expect(result.links).toEqual([
      { from: "musk", to: "frontier", source: "ajout" },
    ]);
  });

  it("garde une boîte dessinée que le modèle a marquée « ajout »", () => {
    const result = fitDiagramToSketch(
      diagram({
        groups: [{ id: "usa", label: "USA" }],
        nodes: [
          node("musk", "Musk"),
          node("mistral", "Mistral", { source: "ajout" }),
        ],
      }),
      sketch,
    );
    expect(result.nodes.map((n) => n.id)).toEqual(["musk", "mistral"]);
    expect(result.nodes[1]!.source).toBe("croquis");
  });

  it("reprend le libellé dessiné d'un cadre que le modèle a accentué", () => {
    const result = fitDiagramToSketch(
      diagram({
        groups: [{ id: "europ", label: "EURÖP" }],
        nodes: [node("mistral", "Mistral")],
      }),
      sketch,
    );
    expect(result.groups.find((g) => g.id === "europ")?.label).toBe("EUROP");
  });
});

// Alpha 0.10.0-2, QA (D2) : sur « Régénérer », le modèle a ajouté des
// boîtes tirées de la transcription (des personnes, « +2 recrutements
// d'avril ») en les déclarant « croquis » ; elles étaient gardées, et les
// boîtes dessinées avaient perdu leurs détails. Chaque nœud est contrôlé
// contre le croquis, quelle que soit sa source.
describe("nœuds absents du croquis, quelle que soit leur source", () => {
  it("retire un nœud non dessiné déclaré « croquis », et rend son libellé en détail au nœud dessiné lié", () => {
    const result = fitDiagramToSketch(
      diagram({
        nodes: [
          node("musk", "Musk"),
          node("mistral", "Mistral"),
          node("claire", "Claire Martin"),
          node("recrut", "+2 recrutements d'avril"),
        ],
        links: [
          { from: "claire", to: "musk", source: "croquis" },
          { from: "mistral", to: "recrut", source: "croquis" },
        ],
      }),
      sketch,
    );
    expect(result.nodes.map((n) => n.id)).toEqual(["musk", "mistral"]);
    expect(result.links).toEqual([]);
    expect(result.nodes.find((n) => n.id === "musk")?.sub).toBe(
      "Claire Martin",
    );
    expect(result.nodes.find((n) => n.id === "mistral")?.sub).toBe(
      "+2 recrutements d'avril",
    );
  });

  it("garde un nœud dessiné dont le modèle a corrigé l'orthographe", () => {
    const typo = scene([
      rect("a", 10, 10, 120, 60),
      text("t-a", "Antropic", 20, 30, "a"),
    ]);
    const result = fitDiagramToSketch(
      diagram({ nodes: [node("a", "Anthropic")] }),
      typo,
    );
    expect(result.nodes.map((n) => n.label)).toEqual(["Anthropic"]);
  });

  it("ne remplace pas un détail déjà présent", () => {
    const result = fitDiagramToSketch(
      diagram({
        nodes: [
          node("musk", "Musk", { sub: "12 000 GPU" }),
          node("x", "Zorglub"),
        ],
        links: [{ from: "x", to: "musk", source: "croquis" }],
      }),
      sketch,
    );
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0]!.sub).toBe("12 000 GPU");
  });
});
