import { beforeAll, describe, expect, it } from "vitest";

import type { Diagram } from "../describe/diagram-schema";
import type { LayoutOptions } from "../layout/common";
import { LAYOUT_FIXTURES } from "../layout/fixtures";
import { layoutDiagram } from "../layout/layout";
import {
  applyEditsToModel,
  EMPTY_EDITS,
  linkKey,
  moveInScene,
  removeFromScene,
  renameInScene,
  restyleScene,
  type SceneEdits,
} from "./edit-scene";
import { textStyle } from "./paint";
import { type DiagramScene, diagramSceneSchema } from "./scene";

// Édition directe du schéma (issue 983, spec validée par William) :
// déplacer, renommer, supprimer, sans rappeler le modèle.
const options: LayoutOptions = {
  measureLabel: (t) => t.length * 7.6,
  measureSub: (t) => t.length * 6.6,
  measureLink: (t) => t.length * 6.2,
  text: textStyle("geist"),
};

const model: Diagram = LAYOUT_FIXTURES["c1-pilote"]!;
let scene: DiagramScene;

beforeAll(async () => {
  scene = await layoutDiagram(model, options);
});

type Rect = { x: number; y: number; w: number; h: number };
const inside = ([x, y]: [number, number], r: Rect) =>
  x > r.x + 1 && x < r.x + r.w - 1 && y > r.y + 1 && y < r.y + r.h - 1;
const touches = ([x, y]: [number, number], r: Rect) =>
  x >= r.x - 1.5 &&
  x <= r.x + r.w + 1.5 &&
  y >= r.y - 1.5 &&
  y <= r.y + r.h + 1.5;

describe("déplacer", () => {
  it("déplace la boîte, re-route ses liens de bord à bord, la scène reste valide", () => {
    const moved = moveInScene(scene, ["postes-testeurs"], 40, 60);
    const before = scene.el["postes-testeurs"]!;
    const after = moved.el["postes-testeurs"]!;
    expect(after.x).toBe(before.x + 40);
    expect(after.y).toBe(before.y + 60);
    for (const link of moved.links) {
      if (link.from !== "postes-testeurs" && link.to !== "postes-testeurs") {
        continue;
      }
      const end =
        link.from === "postes-testeurs"
          ? link.points[0]!
          : link.points[link.points.length - 1]!;
      expect(touches(end, after)).toBe(true);
    }
    expect(diagramSceneSchema.safeParse(moved).success).toBe(true);
  });

  it("le cadre du groupe suit ses boîtes", () => {
    const moved = moveInScene(scene, ["synthese"], 0, 120);
    const group = moved.el["serveur-interne"]!;
    const box = moved.el["synthese"]!;
    expect(group.y + group.h).toBeGreaterThanOrEqual(box.y + box.h);
  });

  it("déplacer un groupe emporte ses boîtes", () => {
    const moved = moveInScene(scene, ["serveur-interne"], 30, 20);
    for (const id of ["transcription", "synthese"]) {
      expect(moved.el[id]!.x).toBe(scene.el[id]!.x + 30);
      expect(moved.el[id]!.y).toBe(scene.el[id]!.y + 20);
    }
  });

  it("garde un groupe sans boîte et ses liens", () => {
    const lone: DiagramScene = {
      ...scene,
      groups: [
        ...scene.groups,
        { id: "vide", label: "Vide", origin: "croquis" },
      ],
      el: { ...scene.el, vide: { x: 400, y: 300, w: 160, h: 60, seed: 1 } },
      links: [
        ...scene.links,
        {
          from: "synthese",
          to: "vide",
          stroke: "plein",
          origin: "croquis",
          points: [
            [0, 0],
            [1, 1],
          ],
        },
      ],
    };
    const moved = moveInScene(lone, ["synthese"], 10, 10);
    expect(moved.el["vide"]).toEqual(lone.el["vide"]);
    expect(diagramSceneSchema.safeParse(moved).success).toBe(true);
  });

  it("agrandit la scène pour garder ce qui sort à droite ou en bas", () => {
    const moved = moveInScene(scene, ["postes-testeurs"], 900, 700);
    const box = moved.el["postes-testeurs"]!;
    expect(moved.width).toBeGreaterThanOrEqual(box.x + box.w);
    expect(moved.height).toBeGreaterThanOrEqual(box.y + box.h);
  });

  it("ne sort pas par la gauche ni par le haut", () => {
    const moved = moveInScene(scene, ["postes-testeurs"], -2000, -2000);
    const box = moved.el["postes-testeurs"]!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
  });
});

describe("renommer", () => {
  it("renomme une boîte et refait sa taille, liens re-routés", () => {
    const renamed = renameInScene(
      scene,
      { kind: "node", id: "synthese" },
      { label: "Synthèse relue et validée par le pilote" },
      options,
    );
    const node = renamed.nodes.find((n) => n.id === "synthese")!;
    expect(node.label).toBe("Synthèse relue et validée par le pilote");
    expect(renamed.el["synthese"]!.w).toBeGreaterThan(scene.el["synthese"]!.w);
    expect(diagramSceneSchema.safeParse(renamed).success).toBe(true);
  });

  it("renomme le détail, l'efface s'il est vide", () => {
    const renamed = renameInScene(
      scene,
      { kind: "node", id: "postes-testeurs" },
      { label: "Postes testeurs", sub: "" },
      options,
    );
    expect(
      renamed.nodes.find((n) => n.id === "postes-testeurs")!.sub,
    ).toBeUndefined();
  });

  it("renomme un groupe et le libellé d'un lien", () => {
    const group = renameInScene(
      scene,
      { kind: "group", id: "serveur-interne" },
      { label: "Serveur du pilote" },
      options,
    );
    expect(group.groups[0]!.label).toBe("Serveur du pilote");
    const link = scene.links.find((l) => l.label)!;
    const relabeled = renameInScene(
      scene,
      { kind: "link", from: link.from, to: link.to },
      { label: "chaque soir" },
      options,
    );
    const after = relabeled.links.find(
      (l) => l.from === link.from && l.to === link.to,
    )!;
    expect(after.label).toBe("chaque soir");
    expect(after.labelAt).toBeDefined();
  });

  it("refuse un libellé de boîte vide", () => {
    const same = renameInScene(
      scene,
      { kind: "node", id: "synthese" },
      { label: "   " },
      options,
    );
    expect(same).toBe(scene);
  });
});

describe("supprimer", () => {
  it("une boîte emporte ses liens", () => {
    const removed = removeFromScene(scene, [
      { kind: "node", id: "relecture-animateur" },
    ])!;
    expect(removed.nodes.map((n) => n.id)).not.toContain("relecture-animateur");
    expect(
      removed.links.some(
        (l) =>
          l.from === "relecture-animateur" || l.to === "relecture-animateur",
      ),
    ).toBe(false);
    expect(removed.el["relecture-animateur"]).toBeUndefined();
    expect(diagramSceneSchema.safeParse(removed).success).toBe(true);
  });

  it("un groupe supprimé garde ses boîtes, hors groupe", () => {
    const removed = removeFromScene(scene, [
      { kind: "group", id: "serveur-interne" },
    ])!;
    expect(removed.groups).toEqual([]);
    expect(
      removed.nodes.find((n) => n.id === "synthese")!.group,
    ).toBeUndefined();
    expect(
      removed.links.some(
        (l) => l.from === "serveur-interne" || l.to === "serveur-interne",
      ),
    ).toBe(false);
    expect(diagramSceneSchema.safeParse(removed).success).toBe(true);
  });

  it("supprime un lien seul", () => {
    const link = scene.links[0]!;
    const removed = removeFromScene(scene, [
      { kind: "link", from: link.from, to: link.to },
    ])!;
    expect(removed.links).toHaveLength(scene.links.length - 1);
    expect(removed.nodes).toHaveLength(scene.nodes.length);
  });

  it("ne supprime pas la dernière boîte", () => {
    const all = scene.nodes.map((n) => ({ kind: "node" as const, id: n.id }));
    expect(removeFromScene(scene, all)).toBeNull();
  });
});

describe("retouches réappliquées au modèle", () => {
  it("renommages et suppressions, si l'élément existe encore", () => {
    const edits: SceneEdits = {
      renamed: {
        synthese: { label: "Synthèse relue" },
        "serveur-interne": { label: "Serveur du pilote" },
        [linkKey({ from: "synthese", to: "relecture-animateur" })]: {
          label: "chaque soir",
        },
        disparu: { label: "Rien" },
      },
      removed: ["capacite-note", linkKey({ from: "x", to: "y" })],
    };
    const next = applyEditsToModel(model, edits);
    expect(next.nodes.find((n) => n.id === "synthese")!.label).toBe(
      "Synthèse relue",
    );
    expect(next.groups[0]!.label).toBe("Serveur du pilote");
    expect(
      next.links.find(
        (l) => l.from === "synthese" && l.to === "relecture-animateur",
      )!.label,
    ).toBe("chaque soir");
    expect(next.nodes.map((n) => n.id)).not.toContain("capacite-note");
    expect(
      next.links.some(
        (l) => l.from === "capacite-note" || l.to === "capacite-note",
      ),
    ).toBe(false);
  });

  it("sans retouche, le modèle est inchangé", () => {
    expect(applyEditsToModel(model, EMPTY_EDITS)).toBe(model);
  });
});

describe("changer de style", () => {
  it("garde les positions et retaille les boîtes", () => {
    const moved = moveInScene(scene, ["postes-testeurs"], 40, 60);
    const wider: LayoutOptions = {
      ...options,
      measureLabel: (t) => t.length * 9,
    };
    const restyled = restyleScene(moved, wider);
    const a = moved.el["postes-testeurs"]!;
    const b = restyled.el["postes-testeurs"]!;
    expect(b.x + b.w / 2).toBeCloseTo(a.x + a.w / 2, 0);
    expect(b.y).toBe(a.y);
    for (const link of restyled.links) {
      for (const p of link.points.slice(1, -1)) {
        for (const n of restyled.nodes) {
          if (n.id === link.from || n.id === link.to) continue;
          expect(inside(p, restyled.el[n.id]!)).toBe(false);
        }
      }
    }
    expect(diagramSceneSchema.safeParse(restyled).success).toBe(true);
  });
});

describe("sur tous les schémas de référence", () => {
  it("déplacer, renommer, supprimer laissent une scène valide", async () => {
    for (const [name, diagram] of Object.entries(LAYOUT_FIXTURES)) {
      let s = await layoutDiagram(diagram, options);
      for (const node of s.nodes) {
        s = moveInScene(s, [node.id], 37, -23);
        s = renameInScene(
          s,
          { kind: "node", id: node.id },
          { label: `${node.label} relu` },
          options,
        );
      }
      for (const group of s.groups) s = moveInScene(s, [group.id], -15, 40);
      const removed =
        removeFromScene(s, [{ kind: "node", id: s.nodes[0]!.id }]) ?? s;
      for (const scene of [s, removed]) {
        const parsed = diagramSceneSchema.safeParse(scene);
        expect(parsed.success, `${name} : ${parsed.error?.message}`).toBe(
          true,
        );
      }
    }
  });
});
