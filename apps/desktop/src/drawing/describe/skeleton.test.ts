import { describe, expect, it } from "vitest";

import { BENCH_CASES } from "./bench/cases";
import { sketch } from "./bench/sketch-builder";
import { buildSkeleton, skeletonForModel } from "./skeleton";

// Squelette construit par le code (spec § 12.1, issue 971) : tout ce qui est
// dessiné y est, sans modèle.
const scene = (id: string) => BENCH_CASES.find((c) => c.id === id)!.scene;

describe("squelette du croquis", () => {
  it("fait des cadres des groupes, et y range les boîtes qu'ils contiennent", () => {
    const s = buildSkeleton(scene("c11-cadres"))!;
    expect(s.groups.map((g) => g.label)).toEqual(["Amérique", "EUROP"]);
    const group = (label: string) =>
      s.nodes.find((n) => n.label === label)?.group;
    expect(group("Atlas")).toBe("amerique");
    expect(group("Borée")).toBe("amerique");
    expect(group("Frontière")).toBe("amerique");
    expect(group("Delta")).toBe("europ");
    // Deux lignes dans une boîte : la première en libellé, la suite en détail.
    expect(s.nodes.find((n) => n.label === "Borée")?.sub).toBe("Cirrus");
    expect(s.links.map((l) => `${l.from}>${l.to}`)).toEqual([
      "atlas>boree",
      "boree>frontiere",
    ]);
  });

  it("prend le titre écrit en haut, fait une note d'une question, et lit une chaîne de gauche à droite", () => {
    const s = buildSkeleton(scene("c2-jardin"))!;
    expect(s.title).toBe("Jardin : étapes");
    expect(s.type).toBe("processus");
    expect(s.direction).toBe("droite");
    const note = s.nodes.find((n) => n.kind === "note");
    expect(note?.label).toBe("avant mars ?");
    expect(s.links).toContainEqual(
      expect.objectContaining({ from: note!.id, to: "premiere-plantation" }),
    );
    expect(s.ends).toEqual(["premiere-plantation"]);
    expect(s.nodes.find((n) => n.id === "trouver-le-terrain")?.sub).toBe(
      "Alice",
    );
  });

  it("lit de haut en bas une chaîne verticale, et un arbre comme un organigramme", () => {
    expect(buildSkeleton(scene("c7-travaux"))!.direction).toBe("bas");
    const tree = buildSkeleton(scene("c3-association"))!;
    expect(tree.type).toBe("organigramme");
    expect(tree.direction).toBe("bas");
    expect(tree.ends.sort()).toEqual(["benevoles", "secretaire", "tresorier"]);
  });

  it("fait des boîtes des textes reliés par des flèches au stylet", () => {
    const s = buildSkeleton(scene("c6-quartier"))!;
    const labels = s.nodes.map((n) => n.label);
    expect(labels).toEqual(
      expect.arrayContaining(["Bibliothèque", "Écoles", "Mairie"]),
    );
    expect(s.links.filter((l) => l.stroke !== "pointillé")).toHaveLength(2);
    expect(s.nodes.find((n) => n.kind === "note")?.label).toBe(
      "prêt de livres ?",
    );
  });

  it("note une flèche dessinée vers rien comme un bout où terminer", () => {
    const s = buildSkeleton(
      sketch(600, 200)
        .box("a", ["Commande"], 10, 60)
        .box("b", ["Préparation"], 200, 60)
        .arrow("a", "b")
        .done(),
    )!;
    expect(s.open).toEqual([]);
    const withOpen = buildSkeleton({
      ...scene("c4-recrutement"),
      elements: [
        ...scene("c4-recrutement").elements,
        {
          id: "ouverte",
          type: "arrow",
          ink: "green",
          x1: 580,
          y1: 90,
          x2: 660,
          y2: 150,
          from: "d",
        },
      ],
    })!;
    expect(withOpen.open).toEqual([{ from: "accueil" }]);
    expect(withOpen.ends).toContain("accueil");
  });

  it("laisse au modèle un texte libre qu'il ne sait pas classer", () => {
    const s = buildSkeleton(
      sketch(600, 300)
        .box("a", ["Atelier"], 10, 60)
        .box("b", ["Magasin"], 300, 60)
        .arrow("a", "b")
        .text("le lundi", 320, 200)
        .done(),
    )!;
    expect(s.loose).toEqual([{ id: "t1", text: "le lundi", near: "magasin" }]);
  });

  it("donne au modèle un JSON sans les champs internes", () => {
    const json = JSON.parse(
      skeletonForModel(buildSkeleton(scene("c2-jardin"))!),
    );
    expect(json.canFinishFrom).toEqual(["premiere-plantation"]);
    expect(json.nodes[0]).not.toHaveProperty("source");
    expect(json.nodes[0].at).toBe("middle left");
  });

  it("ne renvoie rien pour un croquis sans texte ni forme", () => {
    expect(buildSkeleton(sketch(600, 200).done())).toBeNull();
  });

  // Alpha 0.10.0-4, retour de William (face-à-face de deux équipes) : un
  // petit cercle devant un nom qui déborde, deux noms d'équipe en haut d'un
  // même cadre.
  it("prend pour libellé d'un petit cercle le nom qui en déborde", () => {
    const s = buildSkeleton(scene("c13-face-a-face"))!;
    expect(s.nodes.map((n) => n.label).sort()).toEqual(
      [
        "Brandt",
        "Dorian Michaud",
        "Jules Hardy",
        "Rémi Vert",
        "Simon Carré",
        "Yanis Morel",
      ].sort(),
    );
    expect(s.nodes.every((n) => n.kind === "circle")).toBe(true);
  });

  it("fait deux groupes de deux titres en haut d'un même cadre, par colonne", () => {
    const s = buildSkeleton(scene("c13-face-a-face"))!;
    expect(s.groups.map((g) => g.label)).toEqual(["Faucons", "Ours"]);
    const members = (label: string) => {
      const id = s.groups.find((g) => g.label === label)!.id;
      return s.nodes
        .filter((n) => n.group === id)
        .map((n) => n.label)
        .sort();
    };
    expect(members("Faucons")).toEqual(["Brandt", "Rémi Vert", "Simon Carré"]);
    expect(members("Ours")).toEqual([
      "Dorian Michaud",
      "Jules Hardy",
      "Yanis Morel",
    ]);
  });

  it("ne met dans le nom d'un cadre que son titre ; un autre texte du cadre va au modèle", () => {
    const s = buildSkeleton({
      version: 1,
      width: 400,
      height: 300,
      elements: [
        { id: "f", type: "rect", ink: "green", x: 10, y: 10, w: 380, h: 280 },
        {
          id: "h",
          type: "text",
          ink: "green",
          x: 20,
          y: 18,
          text: "Équipe",
          w: 52,
          h: 20,
          in: "f",
        },
        { id: "b", type: "rect", ink: "green", x: 40, y: 80, w: 120, h: 50 },
        {
          id: "bt",
          type: "text",
          ink: "green",
          x: 50,
          y: 90,
          text: "Accueil",
          w: 60,
          h: 20,
          in: "b",
        },
        {
          id: "x",
          type: "text",
          ink: "green",
          x: 220,
          y: 240,
          text: "à revoir",
          w: 64,
          h: 20,
          in: "f",
        },
      ],
    } as never)!;
    expect(s.groups.map((g) => g.label)).toEqual(["Équipe"]);
    expect(s.loose.map((l) => l.text)).toEqual(["à revoir"]);
  });
});

// Point 3 de la QA 0.10.0-5 (option A) : un ajout du modèle reporté dans le
// croquis (boîte et flèche marquées) se relit comme un ajout, même réécrit.
describe("relecture des ajouts reportés dans le croquis", () => {
  const base = sketch(680, 300)
    .box("a", ["Collecte"], 30, 60)
    .box("b", ["Tri"], 260, 60)
    .arrow("a", "b")
    .done();
  const withAddition = (label: string) => ({
    ...base,
    elements: [
      ...base.elements,
      {
        id: "x1",
        type: "rect" as const,
        ink: "green" as const,
        origin: "ajout" as const,
        x: 490,
        y: 60,
        w: 140,
        h: 44,
      },
      {
        id: "x2",
        type: "text" as const,
        ink: "green" as const,
        origin: "ajout" as const,
        x: 500,
        y: 72,
        text: label,
        in: "x1",
      },
      {
        id: "x3",
        type: "arrow" as const,
        ink: "green" as const,
        origin: "ajout" as const,
        x1: 400,
        y1: 90,
        x2: 490,
        y2: 82,
        from: "b",
        to: "x1",
      },
    ],
  });

  it("lit la boîte et la flèche marquées comme des ajouts, le reste comme dessiné", () => {
    const s = buildSkeleton(withAddition("Relecture"))!;
    const source = (label: string) =>
      s.nodes.find((n) => n.label === label)?.source;
    expect(source("Collecte")).toBe("croquis");
    expect(source("Relecture")).toBe("ajout");
    expect(s.links.find((l) => l.to === "relecture")?.source).toBe("ajout");
    expect(s.links.find((l) => l.to === "tri")?.source).toBe("croquis");
    expect(s.drawn).toMatchObject({ collecte: "a", tri: "b", relecture: "x1" });
  });

  it("une boîte ajoutée dont le texte est réécrit reste un ajout", () => {
    const s = buildSkeleton(withAddition("Contrôle qualité"))!;
    expect(s.nodes.find((n) => n.label === "Contrôle qualité")?.source).toBe(
      "ajout",
    );
  });

  it("garde les ajouts refusés de la scène, sans les montrer au modèle", () => {
    const s = buildSkeleton({ ...base, declined: ["Relecture"] })!;
    expect(s.declined).toEqual(["Relecture"]);
    expect(skeletonForModel(s)).not.toContain("Relecture");
  });
});

// Retour de William (alpha 0.10.0-7) : des flèches tirées depuis un cadre
// vers une boîte, dont la pointe s'arrête un peu avant elle, disparaissaient
// du schéma (rien de dessiné perdu, spec § 12.1).
describe("flèches dont un bout n'est pas accroché", () => {
  const ink = "green" as const;
  const text = (
    id: string,
    t: string,
    x: number,
    y: number,
    inId?: string,
  ) => ({
    id,
    type: "text" as const,
    ink,
    x,
    y,
    text: t,
    ...(inId ? { in: inId } : {}),
  });
  const frameScene = (
    arrows: { x1: number; y1: number; x2: number; y2: number }[],
  ) => ({
    version: 1 as const,
    width: 680,
    height: 320,
    elements: [
      { id: "pb", type: "rect" as const, ink, x: 20, y: 20, w: 110, h: 90 },
      text("pbt", "Problemes", 30, 30, "pb"),
      { id: "labo", type: "rect" as const, ink, x: 300, y: 10, w: 200, h: 150 },
      text("labot", "Labo IA", 310, 14, "labo"),
      { id: "oa", type: "rect" as const, ink, x: 320, y: 40, w: 150, h: 40 },
      text("oat", "OpenAI", 330, 50, "oa"),
      { id: "an", type: "rect" as const, ink, x: 320, y: 100, w: 150, h: 40 },
      text("ant", "Anthropic", 330, 110, "an"),
      ...arrows.map((a, i) => ({
        id: `f${i}`,
        type: "arrow" as const,
        ink,
        ...a,
      })),
    ],
  });

  it("une pointe arrêtée à moins de 40 px d'une boîte va à cette boîte", () => {
    const s = buildSkeleton(
      frameScene([{ x1: 300, y1: 95, x2: 152, y2: 70 }]),
    )!;
    expect(s.links.map((l) => `${l.from}>${l.to}`)).toEqual([
      "labo-ia>problemes",
    ]);
    expect(s.open).toEqual([]);
  });

  it("un départ dans le vide d'un cadre part de ce cadre", () => {
    const s = buildSkeleton(
      frameScene([{ x1: 308, y1: 150, x2: 132, y2: 90 }]),
    )!;
    expect(s.links.map((l) => `${l.from}>${l.to}`)).toEqual([
      "labo-ia>problemes",
    ]);
  });

  it("un départ loin de tout part de la boîte la plus proche : rien n'est jeté", () => {
    const s = buildSkeleton(
      frameScene([{ x1: 220, y1: 300, x2: 132, y2: 90 }]),
    )!;
    expect(s.links).toHaveLength(1);
    expect(s.links[0]!.to).toBe("problemes");
  });

  it("une pointe loin de tout reste une flèche ouverte", () => {
    const s = buildSkeleton(
      frameScene([{ x1: 300, y1: 95, x2: 200, y2: 260 }]),
    )!;
    expect(s.links).toEqual([]);
    expect(s.open).toEqual([{ from: "labo-ia" }]);
  });
});

// Issue 990 : un trait sans pointe reste un lien ; ses pointes le suivent.
describe("pointes des liens du squelette", () => {
  const sketchWith = (heads: "none" | "both") => ({
    version: 1 as const,
    width: 680,
    height: 300,
    elements: [
      {
        id: "a",
        type: "rect" as const,
        ink: "green" as const,
        x: 20,
        y: 40,
        w: 120,
        h: 60,
      },
      {
        id: "ta",
        type: "text" as const,
        ink: "green" as const,
        x: 30,
        y: 60,
        text: "Accueil",
        in: "a",
      },
      {
        id: "b",
        type: "rect" as const,
        ink: "green" as const,
        x: 400,
        y: 40,
        w: 120,
        h: 60,
      },
      {
        id: "tb",
        type: "text" as const,
        ink: "green" as const,
        x: 410,
        y: 60,
        text: "Commande",
        in: "b",
      },
      {
        id: "f",
        type: "arrow" as const,
        ink: "green" as const,
        x1: 140,
        y1: 70,
        x2: 400,
        y2: 70,
        from: "a",
        to: "b",
        heads,
      },
    ],
  });

  it("garde un trait sans pointe comme lien, sans pointe", () => {
    const s = buildSkeleton(sketchWith("none"))!;
    expect(s.links).toEqual([
      expect.objectContaining({
        from: "accueil",
        to: "commande",
        heads: "none",
      }),
    ]);
  });

  it("garde les deux pointes", () => {
    const s = buildSkeleton(sketchWith("both"))!;
    expect(s.links[0]).toMatchObject({ heads: "both" });
  });
});
