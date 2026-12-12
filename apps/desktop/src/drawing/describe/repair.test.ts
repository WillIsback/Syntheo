import { describe, expect, it } from "vitest";

import { type DiagramDraft, diagramSchema } from "./diagram-schema";
import { repairDiagram } from "./repair";

function draft(partial: Partial<DiagramDraft>): DiagramDraft {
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
const link = (from: string, to: string, extra: object = {}) => ({
  from,
  to,
  source: "croquis" as const,
  ...extra,
});

describe("réparation de la sortie du modèle (§ 4.2)", () => {
  it("garde un lien vers un groupe comme lien de groupe", () => {
    const out = repairDiagram(
      draft({
        groups: [{ id: "srv", label: "Serveur interne" }],
        nodes: [
          node("postes", "Postes"),
          node("tr", "Transcription", { group: "srv" }),
        ],
        links: [link("postes", "srv")],
      }),
    );
    expect(out?.links).toEqual([link("postes", "srv")]);
  });

  it("fusionne un nœud qui porte le nom d'un groupe avec ce groupe", () => {
    const out = repairDiagram(
      draft({
        groups: [{ id: "srv", label: "Serveur interne" }],
        nodes: [
          node("postes", "Postes"),
          node("serveur", "serveur  Interne"),
          node("tr", "Transcription", { group: "srv" }),
        ],
        links: [link("postes", "serveur"), link("serveur", "postes")],
      }),
    );
    expect(out?.nodes.map((n) => n.id)).toEqual(["postes", "tr"]);
    expect(out?.links).toEqual([link("postes", "srv"), link("srv", "postes")]);
  });

  it("retire les liens orphelins, les boucles et les doublons", () => {
    const out = repairDiagram(
      draft({
        nodes: [node("a", "A"), node("b", "B")],
        links: [
          link("a", "b"),
          link("a", "zz"),
          link("b", "b"),
          link("a", "b"),
        ],
      }),
    );
    expect(out?.links).toEqual([link("a", "b")]);
  });

  it("ne garde qu'un seul nœud fort", () => {
    const out = repairDiagram(
      draft({
        nodes: [
          node("a", "A", { weight: "fort" }),
          node("b", "B", { weight: "fort" }),
        ],
      }),
    );
    expect(out?.nodes.map((n) => n.weight)).toEqual(["fort", "normal"]);
  });

  it("coupe les libellés trop longs avec une ellipse", () => {
    const out = repairDiagram(
      draft({
        nodes: [node("a", "A"), node("b", "B")],
        links: [link("a", "b", { label: "la synthèse revient au poste" })],
      }),
    );
    expect(out?.links[0]?.label).toBe("la synthèse revient…");
    expect(out?.links[0]?.label).toHaveLength(20);
  });

  it("ne fait pas du titre un nœud", () => {
    const out = repairDiagram(
      draft({
        title: "Circuit du pilote",
        nodes: [node("titre", "Circuit du pilote"), node("a", "A")],
      }),
    );
    expect(out?.nodes.map((n) => n.id)).toEqual(["a"]);
  });

  it("normalise les identifiants et retire un groupe inconnu", () => {
    const out = repairDiagram(
      draft({
        nodes: [node("Étape 1", "Un", { group: "absent" }), node("b", "Deux")],
        links: [link("Étape 1", "b")],
      }),
    );
    expect(out?.nodes[0]).toEqual(node("etape-1", "Un"));
    expect(out?.links).toEqual([link("etape-1", "b")]);
  });

  it("borne le nombre de nœuds, de liens et de groupes", () => {
    const nodes = Array.from({ length: 25 }, (_, i) => node(`n${i}`, `N${i}`));
    const links = Array.from({ length: 24 }, (_, i) =>
      link(`n${i}`, `n${i + 1}`),
    );
    const out = repairDiagram(draft({ nodes, links }));
    expect(out?.nodes).toHaveLength(20);
    expect(out?.links).toHaveLength(19);
  });

  it("renvoie null sans aucun nœud utilisable", () => {
    expect(repairDiagram(draft({ nodes: [node("a", "   ")] }))).toBeNull();
  });

  it("produit toujours un schéma valide", () => {
    const out = repairDiagram(
      draft({
        groups: [{ id: "g", label: "Groupe" }],
        nodes: [node("a", "A", { group: "g" }), node("b", "B")],
        links: [link("a", "g"), link("g", "b", { stroke: "pointillé" })],
      }),
    );
    expect(diagramSchema.safeParse(out).success).toBe(true);
  });

  it("laisse au groupe les liens d'un identifiant partagé avec un nœud", () => {
    const out = repairDiagram(
      draft({
        groups: [{ id: "srv", label: "Serveur" }],
        nodes: [node("a", "A"), node("srv", "Disque", { group: "srv" })],
        links: [link("a", "srv")],
      }),
    );
    expect(out?.nodes.map((n) => n.id)).toEqual(["a", "srv-2"]);
    expect(out?.links).toEqual([link("a", "srv")]);
  });
});
