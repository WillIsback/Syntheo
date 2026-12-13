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
});
