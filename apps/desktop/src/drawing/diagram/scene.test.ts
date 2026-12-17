import { describe, expect, it } from "vitest";

import { benchScene } from "./bench-scene";
import { parseDiagramScene, provenanceOf } from "./scene";

describe("parseDiagramScene", () => {
  it("accepte la scène du banc", () => {
    expect(parseDiagramScene(benchScene).success).toBe(true);
  });

  it("refuse une géométrie absente pour un nœud", () => {
    const { el: _el, ...rest } = benchScene;
    const broken = { ...rest, el: {} };
    expect(parseDiagramScene(broken).success).toBe(false);
  });

  it("accepte une icône connue et refuse une icône inconnue", () => {
    const withIcon = (icon: string) => ({
      ...benchScene,
      nodes: benchScene.nodes.map((n, i) => (i === 0 ? { ...n, icon } : n)),
    });
    expect(parseDiagramScene(withIcon("serveur")).success).toBe(true);
    expect(parseDiagramScene(withIcon("fusee")).success).toBe(false);
  });

  it("refuse deux nœuds mis en avant", () => {
    const nodes = benchScene.nodes.map((node) => ({
      ...node,
      weight: "fort" as const,
    }));
    expect(parseDiagramScene({ ...benchScene, nodes }).success).toBe(false);
  });

  it("refuse un lien vers un identifiant inconnu", () => {
    const links = [
      ...benchScene.links,
      { ...benchScene.links[0]!, from: "inconnu" },
    ];
    expect(parseDiagramScene({ ...benchScene, links }).success).toBe(false);
  });

  it("accepte un lien vers un groupe", () => {
    expect(
      benchScene.links.some((link) =>
        benchScene.groups.some((group) => group.id === link.to),
      ),
    ).toBe(true);
    expect(parseDiagramScene(benchScene).success).toBe(true);
  });
});

describe("provenanceOf", () => {
  it("signale les deux provenances de la scène du banc", () => {
    expect(provenanceOf(benchScene)).toEqual({ croquis: true, ajout: true });
  });

  it("ne signale qu'une provenance quand rien n'a été ajouté", () => {
    const scene = {
      ...benchScene,
      nodes: benchScene.nodes.map((node) => ({
        ...node,
        origin: "croquis" as const,
      })),
      links: benchScene.links.map((link) => ({
        ...link,
        origin: "croquis" as const,
      })),
    };
    expect(provenanceOf(scene)).toEqual({ croquis: true, ajout: false });
  });
});
