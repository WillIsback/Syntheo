import { beforeAll, describe, expect, it } from "vitest";

import type { LayoutOptions } from "../layout/common";
import { LAYOUT_FIXTURES } from "../layout/fixtures";
import { layoutDiagram } from "../layout/layout";
import { EMPTY_EDITS, linkKey } from "./edit-scene";
import {
  canRedo,
  canUndo,
  editReducer,
  type EditState,
  hitTest,
  nextInOrder,
  startEditing,
  targetBox,
  visualOrder,
} from "./edit-session";
import { textStyle } from "./paint";
import type { DiagramScene } from "./scene";

// Séance d'édition directe (issue 983) : sélection, historique de la
// séance, clavier ; « Terminer » enregistre, « Annuler » abandonne.
const options: LayoutOptions = {
  measureLabel: (t) => t.length * 7.6,
  measureSub: (t) => t.length * 6.6,
  measureLink: (t) => t.length * 6.2,
  text: textStyle("geist"),
};

let scene: DiagramScene;
let start: EditState;

beforeAll(async () => {
  scene = await layoutDiagram(LAYOUT_FIXTURES["c1-pilote"]!, options);
  start = startEditing(scene, undefined);
});

const center = (id: string): [number, number] => {
  const b = scene.el[id]!;
  return [b.x + b.w / 2, b.y + b.h / 2];
};

describe("hitTest", () => {
  it("trouve la boîte sous le pointeur, avant son groupe", () => {
    expect(hitTest(scene, center("synthese"))).toEqual({
      kind: "node",
      id: "synthese",
    });
  });

  it("trouve le groupe par son titre", () => {
    const g = scene.el["serveur-interne"]!;
    expect(hitTest(scene, [g.x + 20, g.y + 12])).toEqual({
      kind: "group",
      id: "serveur-interne",
    });
  });

  it("trouve un lien près de son trait", () => {
    const link = scene.links[0]!;
    const [a, b] = link.points;
    const point: [number, number] = [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];
    const hit = hitTest(scene, point);
    expect(hit).toMatchObject({ kind: "link" });
  });

  // QA 0.10.0-9 (D4) : un libellé posé sur le trait d'une autre flèche
  // désigne sa propre flèche.
  it("le libellé d'une flèche passe avant le trait d'une autre", () => {
    const crossing: DiagramScene = {
      ...scene,
      links: [
        {
          from: "postes-testeurs",
          to: "synthese",
          stroke: "plein",
          origin: "croquis",
          points: [
            [100, 300],
            [500, 300],
          ],
        },
        {
          from: "transcription",
          to: "synthese",
          label: "chaque soir",
          stroke: "plein",
          origin: "croquis",
          points: [
            [300, 200],
            [300, 400],
          ],
          labelAt: [300, 300],
        },
      ],
    };
    expect(hitTest(crossing, [300, 300])).toEqual({
      kind: "link",
      from: "transcription",
      to: "synthese",
    });
  });

  it("rien dans le vide", () => {
    expect(hitTest(scene, [2, 2])).toBeNull();
  });
});

describe("editReducer", () => {
  it("sélectionne, ajoute avec Maj, vide avec un clic dans le vide", () => {
    let s = editReducer(start, {
      type: "select",
      target: { kind: "node", id: "synthese" },
      add: false,
    });
    s = editReducer(s, {
      type: "select",
      target: { kind: "node", id: "transcription" },
      add: true,
    });
    expect(s.selection).toHaveLength(2);
    s = editReducer(s, { type: "select", target: null, add: false });
    expect(s.selection).toEqual([]);
  });

  it("déplace la sélection, Défaire et Refaire", () => {
    let s = editReducer(start, {
      type: "select",
      target: { kind: "node", id: "synthese" },
      add: false,
    });
    s = editReducer(s, { type: "move", dx: 10, dy: 0 });
    expect(s.scene.el["synthese"]!.x).toBe(scene.el["synthese"]!.x + 10);
    expect(s.edits.moved).toBe(true);
    expect(canUndo(s)).toBe(true);
    s = editReducer(s, { type: "undo" });
    expect(s.scene.el["synthese"]!.x).toBe(scene.el["synthese"]!.x);
    expect(canRedo(s)).toBe(true);
    s = editReducer(s, { type: "redo" });
    expect(s.scene.el["synthese"]!.x).toBe(scene.el["synthese"]!.x + 10);
  });

  it("un glissé n'est qu'un pas d'historique", () => {
    let s = editReducer(start, {
      type: "select",
      target: { kind: "node", id: "synthese" },
      add: false,
    });
    s = editReducer(s, { type: "drag", dx: 5, dy: 5 });
    s = editReducer(s, { type: "drag", dx: 25, dy: 15 });
    s = editReducer(s, { type: "drop" });
    expect(s.scene.el["synthese"]!.x).toBe(scene.el["synthese"]!.x + 25);
    s = editReducer(s, { type: "undo" });
    expect(s.scene.el["synthese"]!.x).toBe(scene.el["synthese"]!.x);
    expect(canUndo(s)).toBe(false);
  });

  it("renomme et retient le renommage", () => {
    const s = editReducer(start, {
      type: "rename",
      target: { kind: "node", id: "synthese" },
      label: "Synthèse relue",
      options,
    });
    expect(s.scene.nodes.find((n) => n.id === "synthese")!.label).toBe(
      "Synthèse relue",
    );
    expect(s.edits.renamed["synthese"]).toEqual({ label: "Synthèse relue" });
  });

  it("supprime la sélection et retient la suppression", () => {
    const link = scene.links[0]!;
    let s = editReducer(start, {
      type: "select",
      target: { kind: "link", from: link.from, to: link.to },
      add: false,
    });
    s = editReducer(s, { type: "remove" });
    expect(s.scene.links).toHaveLength(scene.links.length - 1);
    expect(s.edits.removed).toContain(linkKey(link));
    expect(s.selection).toEqual([]);
  });

  it("Tab passe à l'élément suivant, Maj+Tab au précédent", () => {
    const order = visualOrder(scene);
    let s = editReducer(start, { type: "cycle", back: false });
    expect(s.selection).toEqual([order[0]]);
    s = editReducer(s, { type: "cycle", back: false });
    expect(s.selection).toEqual([order[1]]);
    s = editReducer(s, { type: "cycle", back: true });
    expect(s.selection).toEqual([order[0]]);
  });

  it("garde les retouches d'une séance précédente", () => {
    const s = startEditing(scene, {
      ...EMPTY_EDITS,
      renamed: { a: { label: "x" } },
    });
    const next = editReducer(s, {
      type: "rename",
      target: { kind: "group", id: "serveur-interne" },
      label: "Serveur",
      options,
    });
    expect(Object.keys(next.edits.renamed).sort()).toEqual([
      "a",
      "serveur-interne",
    ]);
  });
});

// QA 0.10.0-9 (D5) : Tab suit l'ordre visuel, puis sort de la surface.
describe("ordre de Tab", () => {
  it("de haut en bas, puis de gauche à droite, chaque élément une fois", () => {
    const order = visualOrder(scene);
    expect(order).toHaveLength(
      scene.nodes.length + scene.groups.length + scene.links.length,
    );
    // Dans une rangée, un élément ne remonte jamais de plus d'une
    // demi-hauteur par rapport au précédent.
    const boxes = order.map((t) => targetBox(scene, t)!);
    for (let i = 1; i < boxes.length; i++) {
      const prev = boxes[i - 1]!;
      expect(boxes[i]!.y).toBeGreaterThan(prev.y - prev.h / 2 - 1);
    }
  });

  it("rend null après le dernier, ou avant le premier", () => {
    const order = visualOrder(scene);
    expect(nextInOrder(scene, null, false)).toEqual(order[0]);
    expect(nextInOrder(scene, null, true)).toEqual(order[order.length - 1]);
    expect(nextInOrder(scene, order[order.length - 1]!, false)).toBeNull();
    expect(nextInOrder(scene, order[0]!, true)).toBeNull();
  });
});

// QA 0.10.0-10 (D5, 2) : rangées par proximité, pas par tranches fixes.
describe("rangées de l'ordre de Tab", () => {
  it("deux boîtes à 4 px d'écart de hauteur forment une rangée, lue de gauche à droite", () => {
    const box = (x: number, y: number) => ({ x, y, w: 120, h: 56, seed: 1 });
    const row = {
      ...scene,
      groups: [],
      links: [],
      nodes: [
        {
          id: "logistique",
          label: "Logistique",
          kind: "box",
          weight: "normal",
          origin: "croquis",
        },
        {
          id: "siege",
          label: "Siège",
          kind: "box",
          weight: "normal",
          origin: "croquis",
        },
        {
          id: "bas",
          label: "Bas",
          kind: "box",
          weight: "normal",
          origin: "croquis",
        },
      ],
      el: {
        logistique: box(400, 538),
        siege: box(100, 542),
        bas: box(50, 640),
      },
    } as DiagramScene;
    expect(
      visualOrder(row).map((t) => (t.kind === "link" ? "" : t.id)),
    ).toEqual(["siege", "logistique", "bas"]);
  });
});

// QA 0.10.0-11 (D5 bis) : un groupe haut ou un long lien n'ouvre pas de
// rangée pour les autres ; la tolérance est bornée.
describe("rangées : groupes et liens", () => {
  const node = (id: string, group?: string) => ({
    id,
    label: id,
    kind: "box",
    weight: "normal",
    origin: "croquis",
    ...(group ? { group } : {}),
  });
  const box = (x: number, y: number, w: number, h: number) => ({
    x,
    y,
    w,
    h,
    seed: 1,
  });
  const usa = {
    ...scene,
    groups: [{ id: "usa", label: "USA", origin: "croquis" }],
    nodes: [node("ventes", "usa"), node("stock", "usa"), node("bas")],
    links: [
      {
        from: "ventes",
        to: "stock",
        stroke: "plein",
        origin: "croquis",
        points: [
          [317.8, 152],
          [317.8, 208],
        ],
      },
    ],
    el: {
      usa: box(226.3, 52, 350, 317),
      ventes: box(258.3, 96, 120, 56),
      stock: box(257.3, 208, 120, 69),
      bas: box(100, 400, 120, 56),
    },
  } as unknown as DiagramScene;
  const ids = (s: DiagramScene) =>
    visualOrder(s).map((t) => (t.kind === "link" ? `${t.from}>${t.to}` : t.id));

  it("un groupe haut n'avale pas ses boîtes : usa, ventes, lien, stock", () => {
    expect(ids(usa)).toEqual(["usa", "ventes", "ventes>stock", "stock", "bas"]);
  });

  it("une boîte à 1 px à droite mais 112 px au-dessus reste avant", () => {
    const order = ids(usa);
    expect(order.indexOf("ventes")).toBeLessThan(order.indexOf("stock"));
  });

  it("un long lien n'ouvre pas de rangée pour les boîtes qui suivent", () => {
    const tall = {
      ...usa,
      groups: [],
      nodes: [node("a"), node("b"), node("c")],
      links: [
        {
          from: "a",
          to: "b",
          stroke: "plein",
          origin: "croquis",
          points: [
            [400, 100],
            [400, 500],
          ],
        },
      ],
      el: {
        a: box(340, 40, 120, 56),
        b: box(340, 500, 120, 56),
        c: box(100, 200, 120, 56),
      },
    } as unknown as DiagramScene;
    expect(ids(tall)).toEqual(["a", "a>b", "c", "b"]);
  });
});
