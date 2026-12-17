import { describe, expect, it } from "vitest";

import { type Diagram, diagramDraftSchema } from "../describe/diagram-schema";
import { repairDiagram } from "../describe/repair";
import { textStyle } from "../diagram/paint";
import type { DiagramScene } from "../diagram/scene";
import { wrapLabel } from "../diagram/text";
import {
  contentTop,
  type LayoutOptions,
  naturalWidth,
  nodeHeight,
  orthogonalRoute,
  routeCrossings,
  secondLines,
  routeAvoiding,
} from "./common";
import { LAYOUT_FIXTURES } from "./fixtures";
import { layoutDiagram } from "./layout";
import { unitLevels } from "./organigramme";
import { stepOrder } from "./processus";

// Mesure fixe, proche de Geist 14/500, 13 et 12 px : la mise en page ne
// dépend pas du moteur de polices en test.
const options: LayoutOptions = {
  measureLabel: (t) => t.length * 7.6,
  measureSub: (t) => t.length * 6.6,
  measureLink: (t) => t.length * 6.2,
  text: textStyle("geist"),
};

type Rect = { x: number; y: number; w: number; h: number };

function overlap(a: Rect, b: Rect) {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  );
}

function onBorder([x, y]: [number, number], r: Rect) {
  const e = 1.5;
  const inX = x >= r.x - e && x <= r.x + r.w + e;
  const inY = y >= r.y - e && y <= r.y + r.h + e;
  const onV = Math.abs(x - r.x) <= e || Math.abs(x - (r.x + r.w)) <= e;
  const onH = Math.abs(y - r.y) <= e || Math.abs(y - (r.y + r.h)) <= e;
  return (inX && onH) || (inY && onV);
}

function checkScene(diagram: Diagram, scene: DiagramScene) {
  const nodes = scene.nodes.map((n) => ({ ...n, box: scene.el[n.id]! }));
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      expect(
        overlap(nodes[i]!.box, nodes[j]!.box),
        `${nodes[i]!.id} / ${nodes[j]!.id}`,
      ).toBe(false);
    }
  }
  for (const [id, box] of Object.entries(scene.el)) {
    expect(box.x, id).toBeGreaterThanOrEqual(0);
    expect(box.x + box.w, id).toBeLessThanOrEqual(scene.width);
    expect(box.y + box.h, id).toBeLessThanOrEqual(scene.height);
    expect(box.y, id).toBeGreaterThanOrEqual(contentTop(diagram) - 1);
  }
  // Un membre est dans la boîte de son groupe.
  for (const n of scene.nodes) {
    if (!n.group) continue;
    const g = scene.el[n.group]!;
    const b = scene.el[n.id]!;
    expect(
      b.x >= g.x &&
        b.y >= g.y &&
        b.x + b.w <= g.x + g.w &&
        b.y + b.h <= g.y + g.h,
      n.id,
    ).toBe(true);
  }
  for (const link of scene.links) {
    const name = `${link.from} → ${link.to}`;
    expect(
      onBorder(link.points[0]!, scene.el[link.from]!),
      `${name} départ`,
    ).toBe(true);
    expect(
      onBorder(link.points[link.points.length - 1]!, scene.el[link.to]!),
      `${name} arrivée`,
    ).toBe(true);
    for (let i = 1; i < link.points.length; i++) {
      const [x1, y1] = link.points[i - 1]!;
      const [x2, y2] = link.points[i]!;
      expect(
        Math.abs(x1 - x2) < 0.5 || Math.abs(y1 - y2) < 0.5,
        `${name} orthogonal`,
      ).toBe(true);
    }
  }
  // Aucune route ne traverse un nœud qui n'est pas l'un de ses bouts.
  for (const link of scene.links) {
    for (const n of scene.nodes) {
      if (n.id === link.from || n.id === link.to) continue;
      if (n.group === link.from || n.group === link.to) continue;
      expect(
        crosses(link.points, scene.el[n.id]!),
        `${link.from} → ${link.to} traverse ${n.id}`,
      ).toBe(false);
    }
  }
  // Aucun libellé de lien ne couvre un nœud.
  for (const link of scene.links) {
    if (!link.label || !link.labelAt) continue;
    const w = options.measureLink(link.label) + 8;
    const label = {
      x: link.labelAt[0] - w / 2,
      y: link.labelAt[1] - 8,
      w,
      h: 16,
    };
    for (const n of scene.nodes) {
      expect(
        overlap(label, scene.el[n.id]!),
        `libellé « ${link.label} » sur ${n.id}`,
      ).toBe(false);
    }
  }
  expect(scene.links).toHaveLength(diagram.links.length);
}

describe("mise en page des schémas du banc (lot 5)", () => {
  it.each(Object.entries(LAYOUT_FIXTURES))(
    "%s : géométrie saine",
    async (_, diagram) => {
      checkScene(diagram, await layoutDiagram(diagram, options));
    },
  );

  it.each(Object.entries(LAYOUT_FIXTURES))(
    "%s : déterministe",
    async (_, diagram) => {
      const a = await layoutDiagram(diagram, options);
      const b = await layoutDiagram(diagram, options);
      expect(b).toEqual(a);
    },
  );

  it("garde la mise en page de chaque cas (instantané)", async () => {
    const all: Record<string, unknown> = {};
    for (const [id, diagram] of Object.entries(LAYOUT_FIXTURES)) {
      const scene = await layoutDiagram(diagram, options);
      all[id] = {
        size: [scene.width, scene.height],
        el: scene.el,
        links: scene.links.map((l) => [
          l.from,
          l.to,
          l.points,
          l.labelAt ?? null,
        ]),
      };
    }
    expect(all).toMatchSnapshot();
  });
});

const node = (id: string, extra: object = {}) => ({
  id,
  label: `Étape ${id}`,
  source: "croquis" as const,
  ...extra,
});
const link = (from: string, to: string) => ({
  from,
  to,
  source: "croquis" as const,
});

describe("gabarit processus", () => {
  it("suit l'ordre des liens, pas celui des nœuds", () => {
    const diagram: Diagram = {
      type: "processus",
      title: "",
      direction: "droite",
      groups: [],
      nodes: [node("c"), node("a"), node("b")],
      links: [link("a", "b"), link("b", "c")],
    };
    expect(stepOrder(diagram)).toEqual(["a", "b", "c"]);
  });

  it("passe à la ligne au-delà de cinq étapes", async () => {
    const ids = ["a", "b", "c", "d", "e", "f", "g"];
    const diagram: Diagram = {
      type: "processus",
      title: "Titre",
      direction: "droite",
      groups: [],
      nodes: ids.map((id) => node(id)),
      links: ids.slice(1).map((id, i) => link(ids[i]!, id)),
    };
    const scene = await layoutDiagram(diagram, options);
    expect(scene.el.e!.y).toBe(scene.el.a!.y);
    expect(scene.el.f!.y).toBeGreaterThan(scene.el.a!.y + scene.el.a!.h);
    expect(scene.el.f!.x).toBe(scene.el.a!.x);
    expect(scene.width).toBe(680);
    checkScene(diagram, scene);
  });

  it("met les étapes en colonne pour une lecture de haut en bas", async () => {
    const diagram: Diagram = {
      type: "processus",
      title: "",
      direction: "bas",
      groups: [],
      nodes: [
        node("a"),
        node("b"),
        node("n", { kind: "note", label: "budget ?" }),
      ],
      links: [link("a", "b"), link("b", "n")],
    };
    const scene = await layoutDiagram(diagram, options);
    expect(scene.el.a!.x).toBe(scene.el.b!.x);
    expect(scene.el.b!.y).toBeGreaterThan(scene.el.a!.y);
    expect(scene.el.n!.y).toBeGreaterThan(scene.el.b!.y + scene.el.b!.h);
    checkScene(diagram, scene);
  });
});

describe("haut du contenu", () => {
  // Cas relevé dans l'application : un retour de la dernière étape vers la
  // première passe au-dessus de la rangée ; route et libellés restaient
  // sous le surtitre « Schéma · Processus ».
  const retour: Diagram = {
    type: "processus",
    title: "",
    direction: "droite",
    groups: [],
    nodes: [
      { id: "postes", label: "Postes", source: "croquis" },
      {
        id: "serveur",
        label: "Serveur",
        sub: "Serveur interne, rien ne sort",
        source: "croquis",
      },
      { id: "transcription", label: "Transcription", source: "ajout" },
      { id: "synthese", label: "Synthèse", source: "ajout" },
      {
        id: "capacite-note",
        label: "Capacité du serveur si 10 services ?",
        kind: "note",
        icon: "alerte",
        source: "ajout",
      },
    ],
    links: [
      {
        from: "postes",
        to: "serveur",
        label: "Audio et notes",
        source: "croquis",
      },
      { from: "serveur", to: "transcription", label: "1", source: "ajout" },
      { from: "transcription", to: "synthese", label: "2", source: "ajout" },
      {
        from: "synthese",
        to: "postes",
        label: "Retour, validation",
        source: "ajout",
      },
      {
        from: "capacite-note",
        to: "serveur",
        label: "Lina, avant mars",
        source: "ajout",
      },
    ],
  };

  it("garde routes et libellés sous le surtitre", async () => {
    const scene = await layoutDiagram(retour, options);
    const top = contentTop(retour);
    for (const link of scene.links) {
      for (const [, y] of link.points) {
        expect(y, `${link.from} → ${link.to}`).toBeGreaterThanOrEqual(top - 1);
      }
      if (link.labelAt) {
        expect(link.labelAt[1] - 8, link.label).toBeGreaterThanOrEqual(top - 1);
      }
    }
    checkScene(retour, scene);
  });
});

describe("gabarit processus, rangées", () => {
  it("relie une rangée à la suivante par le haut de l'étape suivante", async () => {
    const scene = await layoutDiagram(LAYOUT_FIXTURES["c10-salon"]!, options);
    const wrap = scene.links.find(
      (l) => scene.el[l.to]!.y > scene.el[l.from]!.y + scene.el[l.from]!.h,
    )!;
    const target = scene.el[wrap.to]!;
    const end = wrap.points[wrap.points.length - 1]!;
    expect(end[1]).toBe(target.y);
    expect(end[0]).toBeGreaterThan(target.x);
    expect(end[0]).toBeLessThan(target.x + target.w);
  });

  it("ne coupe pas un mot faute de largeur : moins d'étapes par rangée", async () => {
    const diagram = LAYOUT_FIXTURES["c4-recrutement"]!;
    const scene = await layoutDiagram(diagram, options);
    for (const n of diagram.nodes) {
      const longest = Math.max(
        ...n.label.split(/\s+/).map((w) => options.measureLabel(w)),
      );
      const indent = n.icon ? 22 : 0;
      expect(longest, n.id).toBeLessThanOrEqual(
        scene.el[n.id]!.w - 18 * 2 - 8 - indent,
      );
    }
  });
});

describe("icônes des nœuds", () => {
  it("réserve la place de l'icône dans la largeur du nœud et la garde dans la scène", async () => {
    const make = (icon?: "serveur") => ({
      type: "processus" as const,
      title: "",
      direction: "droite" as const,
      groups: [],
      nodes: [
        node("a", { label: "Serveur de calcul", ...(icon ? { icon } : {}) }),
        node("b"),
      ],
      links: [link("a", "b")],
    });
    const plain = await layoutDiagram(make(), options);
    const iconic = await layoutDiagram(make("serveur"), options);
    expect(iconic.nodes[0]!.icon).toBe("serveur");
    expect(plain.nodes[0]!.icon).toBeUndefined();
    expect(naturalWidth({ ...make("serveur").nodes[0]! }, options)).toBe(
      naturalWidth({ ...make().nodes[0]! }, options) + 22,
    );
  });
});

describe("gabarit organigramme", () => {
  it("borne la profondeur à trois niveaux", () => {
    const { level } = unitLevels(
      ["a", "b", "c", "d"],
      [
        ["a", "b"],
        ["b", "c"],
        ["c", "d"],
      ],
    );
    expect([...level.values()]).toEqual([0, 1, 2, 2]);
  });

  it("passe à la ligne un niveau trop large", async () => {
    const ids = ["chef", "a", "b", "c", "d", "e", "f"];
    const diagram: Diagram = {
      type: "organigramme",
      title: "",
      direction: "bas",
      groups: [],
      nodes: ids.map((id) => node(id)),
      links: ids.slice(1).map((id) => link("chef", id)),
    };
    const scene = await layoutDiagram(diagram, options);
    const ys = new Set(ids.slice(1).map((id) => scene.el[id]!.y));
    expect(ys.size).toBe(2);
    checkScene(diagram, scene);
  });
});

describe("routes orthogonales", () => {
  it("relie deux boîtes face à face par un segment droit", () => {
    expect(
      orthogonalRoute(
        { x: 0, y: 0, w: 100, h: 60 },
        { x: 150, y: 10, w: 100, h: 60 },
      ),
    ).toEqual([
      [100, 35],
      [150, 35],
    ]);
  });

  it("coude au milieu du plus grand écart quand elles sont décalées", () => {
    expect(
      orthogonalRoute(
        { x: 0, y: 0, w: 100, h: 60 },
        { x: 300, y: 200, w: 100, h: 60 },
      ),
    ).toEqual([
      [100, 30],
      [200, 30],
      [200, 230],
      [300, 230],
    ]);
    expect(
      orthogonalRoute(
        { x: 0, y: 0, w: 100, h: 60 },
        { x: 150, y: 300, w: 100, h: 60 },
      ),
    ).toEqual([
      [50, 60],
      [50, 180],
      [200, 180],
      [200, 300],
    ]);
  });

  it("contourne une boîte placée sur le chemin", () => {
    const note = { x: 28, y: 358, w: 128, h: 50 };
    const target = { x: 190, y: 95, w: 135, h: 75 };
    const obstacle = { x: 24, y: 230, w: 136, h: 87 };
    const route = routeAvoiding(note, target, [obstacle], "vertical");
    expect(crosses(route, obstacle)).toBe(false);
    expect(route[route.length - 1]![1]).toBe(target.y + target.h);
  });

  it("garde la route directe quand rien ne gêne", () => {
    const a = { x: 0, y: 0, w: 100, h: 60 };
    const b = { x: 150, y: 10, w: 100, h: 60 };
    expect(routeAvoiding(a, b, [], "auto")).toEqual(orthogonalRoute(a, b));
  });
});

function crosses(points: [number, number][], r: Rect) {
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    const left = Math.min(x1, x2);
    const right = Math.max(x1, x2);
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    if (left < r.x + r.w && right > r.x && top < r.y + r.h && bottom > r.y)
      return true;
  }
  return false;
}

// Banc 12c : une personne ajoutée ne masque plus le détail dessiné (« Borée /
// Cirrus » devenait « Borée / Hugo Martel »). Les deux lignes restent, le
// détail d'abord.
describe("détail et personne d'un nœud", () => {
  const base = { id: "b", label: "Borée", source: "croquis" as const };
  it("garde le détail dessiné et la personne, le détail d'abord", () => {
    expect(
      secondLines({ ...base, sub: "Cirrus", person: "Hugo Martel" }),
    ).toEqual(["Cirrus", "Hugo Martel"]);
    expect(secondLines({ ...base, person: "Hugo Martel" })).toEqual([
      "Hugo Martel",
    ]);
    expect(secondLines(base)).toEqual([]);
  });
  it("compte une ligne de plus quand les deux sont là", () => {
    const one = nodeHeight({ ...base, sub: "Cirrus" }, 160, options);
    const two = nodeHeight(
      { ...base, sub: "Cirrus", person: "Hugo Martel" },
      160,
      options,
    );
    expect(two - one).toBeCloseTo(options.text.subLine, 0);
  });
});

// Issue 990 : les pointes d'un lien dessiné vont jusqu'au schéma placé.
describe("pointes des liens", () => {
  it("passent du brouillon du modèle à la scène", async () => {
    const draft = diagramDraftSchema.parse({
      type: "flux",
      direction: "droite",
      nodes: [
        { id: "a", label: "Accueil", source: "croquis" },
        { id: "b", label: "Commande", source: "croquis" },
        { id: "c", label: "Livraison", source: "croquis" },
      ],
      links: [
        { from: "a", to: "b", heads: "none", source: "croquis" },
        { from: "b", to: "c", heads: "both", source: "croquis" },
        { from: "a", to: "c", heads: "n'importe", source: "ajout" },
      ],
    });
    const diagram = repairDiagram(draft)!;
    const scene = await layoutDiagram(diagram, options);
    const heads = (from: string, to: string) =>
      scene.links.find((l) => l.from === from && l.to === to)?.heads;
    expect(heads("a", "b")).toBe("none");
    expect(heads("b", "c")).toBe("both");
    expect(heads("a", "c")).toBeUndefined();
  });
});

// QA 0.10.0-17 : schéma des captures (croquis « Revue d'architecture »).
function architecture(en = false): Diagram {
  return {
    type: "processus",
    title: "",
    direction: "droite",
    groups: [],
    nodes: [
      {
        id: "postes",
        label: en ? "Workstations" : "Postes",
        source: "croquis",
      },
      {
        id: "serveur",
        label: en ? "Server" : "Serveur",
        sub: en ? "Internal server" : "Serveur interne",
        person: en ? "Lina, before March" : "Lina, avant mars",
        source: "croquis",
      },
      {
        id: "capacite",
        label: en ? "Server capacity?" : "Capacité du serveur ?",
        kind: "note",
        source: "croquis",
      },
      { id: "transcription", label: "Transcription", source: "ajout" },
      { id: "synthese", label: en ? "Summary" : "Synthèse", source: "ajout" },
    ],
    links: [
      {
        from: "postes",
        to: "serveur",
        label: en ? "Audio and notes" : "Audio et notes",
        source: "croquis",
      },
      {
        from: "capacite",
        to: "serveur",
        stroke: "pointillé",
        source: "croquis",
      },
      {
        from: "serveur",
        to: "postes",
        label: en ? "Review, approval" : "Retour, validation",
        source: "ajout",
      },
      { from: "serveur", to: "transcription", label: "1", source: "ajout" },
      { from: "transcription", to: "synthese", label: "2", source: "ajout" },
    ],
  } as Diagram;
}

describe("liens opposés entre deux boîtes (QA 0.10.0-17, D-C1)", () => {
  for (const en of [false, true]) {
    it(`prennent deux tracés distincts, libellés lisibles (${en ? "en" : "fr"})`, async () => {
      const scene = await layoutDiagram(architecture(en), options);
      const there = scene.links.find((l) => l.from === "postes")!;
      const back = scene.links.find(
        (l) => l.from === "serveur" && l.to === "postes",
      )!;
      // Aucun segment de l'un ne court sur un segment de l'autre.
      const segments = (p: [number, number][]) =>
        p.slice(1).map((q, i) => [p[i]!, q] as const);
      for (const other of scene.links.filter((l) => l !== back)) {
        for (const [a1, a2] of segments(other.points)) {
          for (const [b1, b2] of segments(back.points)) {
            const sameH =
              a1[1] === a2[1] &&
              b1[1] === b2[1] &&
              a1[1] === b1[1] &&
              Math.min(Math.max(a1[0], a2[0]), Math.max(b1[0], b2[0])) -
                Math.max(Math.min(a1[0], a2[0]), Math.min(b1[0], b2[0])) >
                0;
            const sameV =
              a1[0] === a2[0] &&
              b1[0] === b2[0] &&
              a1[0] === b1[0] &&
              Math.min(Math.max(a1[1], a2[1]), Math.max(b1[1], b2[1])) -
                Math.max(Math.min(a1[1], a2[1]), Math.min(b1[1], b2[1])) >
                0;
            expect(
              sameH || sameV,
              JSON.stringify([other.points, back.points]),
            ).toBe(false);
          }
        }
      }
      // Libellés : ni l'un sur l'autre, ni sur une boîte.
      const rect = (l: typeof there) => {
        const w = options.measureLink(l.label!) + 8;
        return { x: l.labelAt![0] - w / 2, y: l.labelAt![1] - 8, w, h: 16 };
      };
      expect(overlap(rect(there), rect(back))).toBe(false);
      for (const n of scene.nodes) {
        const box = scene.el[n.id]!;
        expect(overlap(rect(there), box), `${n.id} / aller`).toBe(false);
        expect(overlap(rect(back), box), `${n.id} / retour`).toBe(false);
      }
    });
  }
});

describe("détail et personne entiers (QA 0.10.0-17, D-C2 ; 0.10.0-18, D-C2 bis)", () => {
  // Écriture du Tableau : libellés étroits, détails larges. Le détail se
  // replie sur deux lignes au plus, jamais coupé par « … ».
  const narrow: LayoutOptions = {
    ...options,
    measureLabel: (t) => t.length * 6.5,
    measureSub: (t) => t.length * 7,
  };
  for (const en of [false, true]) {
    it(`se replient sans être coupés (${en ? "en" : "fr"})`, async () => {
      const diagram = architecture(en);
      const scene = await layoutDiagram(diagram, narrow);
      const server = diagram.nodes.find((n) => n.id === "serveur")!;
      const box = scene.el.serveur!;
      for (const line of [server.sub!, server.person!]) {
        const lines = wrapLabel(line, box.w - 18 * 2, narrow.measureSub, 2);
        expect(lines.join(" "), line).toBe(line);
      }
      expect(box.h).toBe(nodeHeight(server, box.w, narrow));
    });
  }
});

// QA 0.10.0-18 (D-C1 bis, D-C2 bis) : croquis des captures, mesures proches
// du Tableau (Kalam 16 / 14 px). Entre deux étapes voisines, la flèche est
// directe, son libellé dans l'écart ; le détail se replie avant qu'on
// retire une colonne ; quatre colonnes, aucun croisement.
describe("croquis des captures au Tableau (QA 0.10.0-18)", () => {
  const kalam: LayoutOptions = {
    ...options,
    measureLabel: (t) => t.length * 7,
    measureSub: (t) => t.length * 6.5,
    measureLink: (t) => t.length * 6.4,
    text: textStyle("kalam"),
  };
  const capture = (en: boolean): Diagram => {
    const d = architecture(en);
    return {
      ...d,
      links: d.links.map((l) =>
        en && l.label === "Audio and notes" ? { ...l, label: "Recordings" } : l,
      ),
    };
  };

  for (const en of [false, true]) {
    const lang = en ? "en" : "fr";
    it(`flèche directe entre étapes voisines, libellé dans l'écart (${lang})`, async () => {
      const scene = await layoutDiagram(capture(en), kalam);
      const there = scene.links.find((l) => l.from === "postes")!;
      expect(there.points, JSON.stringify(there.points)).toHaveLength(2);
      expect(there.points[0]![1]).toBe(there.points[1]![1]);
      const w = kalam.measureLink(there.label!) + 8;
      const label = {
        x: there.labelAt![0] - w / 2,
        y: there.labelAt![1] - 8,
        w,
        h: 16,
      };
      for (const n of scene.nodes) {
        expect(overlap(label, scene.el[n.id]!), n.id).toBe(false);
      }
    });

    it(`quatre colonnes et aucun croisement (${lang})`, async () => {
      const scene = await layoutDiagram(capture(en), kalam);
      const steps = ["postes", "serveur", "transcription", "synthese"];
      const ys = steps.map((id) => scene.el[id]!.y + scene.el[id]!.h / 2);
      expect(new Set(ys).size, JSON.stringify(ys)).toBe(1);
      for (let i = 0; i < scene.links.length; i++) {
        for (let j = i + 1; j < scene.links.length; j++) {
          expect(
            routeCrossings(scene.links[i]!.points, scene.links[j]!.points),
            `${i} × ${j}`,
          ).toBe(0);
        }
      }
    });
  }
});

// QA 0.10.0-19 (D2) : croquis à deux cadres, mis en Processus, avec un lien
// ajouté libellé entre deux étapes voisines. L'écart élargi vaut pour toute
// la colonne ; les cadres ne se chevauchent pas ; chaque étape reste dans
// le sien.
describe("processus à deux cadres (QA 0.10.0-19)", () => {
  const twoFrames = {
    type: "processus",
    title: "",
    direction: "droite",
    groups: [
      { id: "usa", label: "USA" },
      { id: "europe", label: "EUROPE" },
    ],
    nodes: [
      { id: "ventes", label: "Ventes", group: "usa", source: "croquis" },
      {
        id: "stock",
        label: "Stock",
        sub: "12 000 unités",
        group: "usa",
        source: "croquis",
      },
      {
        id: "entrepot-dallas",
        label: "Entrepot Dallas",
        group: "usa",
        source: "croquis",
      },
      {
        id: "logistique",
        label: "Logistique",
        group: "europe",
        source: "croquis",
      },
      { id: "siege", label: "Siege", group: "europe", source: "croquis" },
      {
        id: "equipe-lyon",
        label: "Equipe Lyon",
        group: "europe",
        source: "croquis",
      },
      {
        id: "controle-qualite",
        label: "Controle qualite",
        group: "usa",
        source: "ajout",
      },
    ],
    links: [
      { from: "entrepot-dallas", to: "equipe-lyon", source: "croquis" },
      { from: "ventes", to: "stock", label: "dépend de", source: "ajout" },
      {
        from: "equipe-lyon",
        to: "entrepot-dallas",
        label: "retour",
        source: "ajout",
      },
      { from: "stock", to: "controle-qualite", source: "croquis" },
    ],
  } as Diagram;

  it("ne fait pas se chevaucher les cadres, chaque étape dans le sien", async () => {
    const scene = await layoutDiagram(twoFrames, options);
    const usa = scene.el.usa!;
    const europe = scene.el.europe!;
    expect(overlap(usa, europe), JSON.stringify([usa, europe])).toBe(false);
    for (const n of twoFrames.nodes) {
      const box = scene.el[n.id]!;
      const other = n.group === "usa" ? europe : usa;
      expect(overlap(box, other), n.id).toBe(false);
    }
  });

  it("aligne les colonnes d'une rangée à l'autre", async () => {
    const scene = await layoutDiagram(twoFrames, options);
    const order = stepOrder(twoFrames);
    const rows = new Map<number, number[]>();
    for (const id of order) {
      const box = scene.el[id]!;
      rows.set(box.y + box.h / 2, [
        ...(rows.get(box.y + box.h / 2) ?? []),
        box.x,
      ]);
    }
    const [first, ...others] = [...rows.values()];
    for (const row of others) {
      expect(row, JSON.stringify([...rows.values()])).toEqual(
        first!.slice(0, row.length),
      );
    }
  });
});
