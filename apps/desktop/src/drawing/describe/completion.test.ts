import { describe, expect, it } from "vitest";

import { BENCH_CASES } from "./bench/cases";
import {
  type Completion,
  completeSkeleton,
  completionSchema,
  EMPTY_COMPLETION,
} from "./completion";
import { buildSkeleton } from "./skeleton";

// Fusion des compléments du modèle (spec § 12.1 et 12.2, issue 971) : le
// dessin reste tel quel, chaque ajout est contrôlé par le code.
const skeleton = (id: string) =>
  buildSkeleton(BENCH_CASES.find((c) => c.id === id)!.scene)!;
const answer = (partial: Partial<Completion>): Completion => ({
  ...EMPTY_COMPLETION,
  ...partial,
});

describe("compléments du modèle au squelette", () => {
  it("donne un schéma valide sans aucune réponse du modèle", () => {
    const diagram = completeSkeleton(skeleton("c11-cadres"), EMPTY_COMPLETION)!;
    expect(diagram.nodes.map((n) => n.label)).toEqual([
      "Atlas",
      "Borée",
      "Frontière",
      "Delta",
    ]);
    expect(diagram.groups).toHaveLength(2);
    expect(diagram.nodes.every((n) => n.source === "croquis")).toBe(true);
  });

  it("ajoute détails et responsables aux boîtes dessinées seulement", () => {
    const diagram = completeSkeleton(
      skeleton("c2-jardin"),
      answer({
        type: "processus",
        details: [
          { id: "trouver-le-terrain", person: "Alice", sub: "avant janvier" },
          { id: "inconnue", sub: "Paula Renard" },
        ],
      }),
    )!;
    const terrain = diagram.nodes.find((n) => n.id === "trouver-le-terrain")!;
    // Le nom écrit sous le libellé passe en responsable.
    expect(terrain.person).toBe("Alice");
    expect(terrain.sub).toBe("avant janvier");
    expect(JSON.stringify(diagram)).not.toContain("Paula");
  });

  it("termine le schéma au bout d'une chaîne, jamais ailleurs", () => {
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({
        completions: [
          { from: "accueil", label: "Première mission", what: "step" },
          { from: "annonce", label: "Diffusion", what: "step" },
          { from: "entretien", label: "Visite du local", what: "step" },
        ],
      }),
    )!;
    const added = diagram.nodes.filter((n) => n.source === "ajout");
    expect(added.map((n) => n.label)).toEqual(["Première mission"]);
    expect(diagram.links).toContainEqual(
      expect.objectContaining({ from: "accueil", to: added[0]!.id }),
    );
  });

  it("garde 5 ajouts au plus, qui peuvent se suivre", () => {
    const steps = ["Un", "Deux", "Trois", "Quatre", "Cinq", "Six"];
    let from = "accueil";
    const completions = steps.map((label) => {
      const item = { from, label, what: "step" as const };
      from = label.toLowerCase();
      return item;
    });
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({ completions }),
    )!;
    expect(diagram.nodes.filter((n) => n.source === "ajout")).toHaveLength(5);
  });

  it("met une personne en responsable et un chiffre en détail, pas en boîte", () => {
    const diagram = completeSkeleton(
      skeleton("c3-association"),
      answer({
        completions: [
          { from: "benevoles", label: "Nina", what: "person" },
          { from: "tresorier", label: "3 200 €" },
        ],
      }),
    )!;
    expect(diagram.nodes).toHaveLength(4);
    expect(diagram.nodes.find((n) => n.id === "benevoles")?.person).toBe(
      "Nina",
    );
    expect(diagram.nodes.find((n) => n.id === "tresorier")?.sub).toContain(
      "3 200 €",
    );
  });

  it("corrige une faute, mais ne remplace pas un mot écrit", () => {
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({
        labels: [
          { id: "annonce", label: "Annonces" },
          { id: "entretien", label: "Sélection" },
        ],
      }),
    )!;
    // Issue 978 : ajouter une lettre n'est pas corriger une faute.
    expect(diagram.nodes.map((n) => n.label)).toEqual([
      "Annonce",
      "Entretien",
      "Formation",
      "Accueil",
    ]);
  });

  // Issue 978 (retour de William, 0.10.0-7) : « Presidente » réécrit en
  // « Presidentne » ou « President(e) » ; une lettre inversée reste corrigée.
  it.each([
    ["Presidente", "Presidentne", "Presidente"],
    ["Presidente", "President(e)", "Presidente"],
    ["Contrôel", "Contrôle", "Contrôle"],
  ])(
    "libellé écrit « %s », proposé « %s » : « %s »",
    (written, proposed, kept) => {
      const diagram = completeSkeleton(
        {
          type: "organigramme",
          direction: "bas",
          title: "",
          groups: [],
          nodes: [
            { id: "n", label: written, source: "croquis", at: "top left" },
          ],
          links: [],
          open: [],
          loose: [],
          ends: [],
          written: [written],
          declined: [],
          drawn: {},
        },
        answer({ labels: [{ id: "n", label: proposed }] }),
      )!;
      expect(diagram.nodes[0]!.label).toBe(kept);
    },
  );

  it("ajoute un lien entre éléments existants, marqué « ajout »", () => {
    const diagram = completeSkeleton(
      skeleton("c11-cadres"),
      answer({
        links: [
          { from: "delta", to: "atlas", label: "concurrence" },
          { from: "delta", to: "inventee" },
        ],
      }),
    )!;
    expect(diagram.links.filter((l) => l.source === "ajout")).toEqual([
      { from: "delta", to: "atlas", label: "concurrence", source: "ajout" },
    ]);
  });

  it("lit une réponse partielle ou fausse sans la rejeter", () => {
    const parsed = completionSchema.parse({
      type: "inconnu",
      details: "rien",
      completions: [{ from: "accueil", label: "Suite", what: "autre" }],
    });
    expect(parsed.type).toBeUndefined();
    expect(parsed.details).toEqual([]);
    expect(parsed.completions).toEqual([
      {
        from: "accueil",
        label: "Suite",
        what: undefined,
        linkLabel: undefined,
      },
    ]);
  });

  // Spec § 12.8 : la consigne de l'utilisateur prime sur la règle d'ajout
  // (ajouts possibles depuis toute boîte), jamais sur ce qui est dessiné.
  it("sur consigne, ajoute depuis n'importe quelle boîte, 5 au plus", () => {
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({
        completions: [
          { from: "entretien", label: "Visite du local", what: "step" },
        ],
        labels: [{ id: "entretien", label: "Sélection" }],
      }),
      { instructed: true },
    )!;
    expect(diagram.nodes.map((n) => n.label)).toContain("Visite du local");
    expect(diagram.nodes.map((n) => n.label)).toContain("Entretien");
  });
});

// Point 3 de la QA 0.10.0-5 (option A) : une boîte ajoutée que l'utilisateur
// a supprimée du croquis ne revient pas.
describe("ajouts refusés", () => {
  it("n'ajoute pas de nouveau une boîte supprimée par l'utilisateur", () => {
    const s = skeleton("c1-pilote");
    const from = s.ends[0] ?? s.nodes[0]!.id;
    const proposal = answer({
      completions: [{ from, label: "Relecture par l'animateur", what: "step" }],
    });
    const before = completeSkeleton(s, proposal, { instructed: true })!;
    expect(
      before.nodes.some((n) => n.label === "Relecture par l'animateur"),
    ).toBe(true);
    const after = completeSkeleton(
      { ...s, declined: ["relecture par l’animateur"] },
      proposal,
      { instructed: true },
    )!;
    expect(
      after.nodes.some((n) => n.label === "Relecture par l'animateur"),
    ).toBe(false);
  });
});

// QA 0.10.0-17 (point 7) : sur le vrai serveur, un ajout qui suit un autre
// ajout le désigne par son libellé, pas par un identifiant. Un libellé qui
// désigne un seul nœud est accepté ; un renvoi inconnu (« c1 ») est écarté.
describe("ajouts enchaînés par leur libellé", () => {
  it("accepte un libellé sans ambiguïté, accents et casse ignorés", () => {
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({
        completions: [
          { from: "accueil", label: "Contrôle qualité", what: "step" },
          { from: "Controle qualite", label: "Hugo Martin", what: "person" },
          { from: "Controle qualite", label: "Expédition", what: "step" },
          { from: "c1", label: "Livraison", what: "step" },
        ],
      }),
    )!;
    const added = diagram.nodes.filter((n) => n.source === "ajout");
    expect(added.map((n) => n.label)).toEqual([
      "Contrôle qualité",
      "Expédition",
    ]);
    expect(added[0]!.person).toBe("Hugo Martin");
    expect(diagram.links).toContainEqual(
      expect.objectContaining({ from: added[0]!.id, to: added[1]!.id }),
    );
  });

  it("écarte un libellé que portent deux nœuds", () => {
    const diagram = completeSkeleton(
      skeleton("c4-recrutement"),
      answer({
        completions: [
          { from: "accueil", label: "Suivi", what: "step" },
          { from: "suivi", label: "Suivi", what: "step" },
          { from: "Suivi", label: "Bilan", what: "step" },
        ],
      }),
    )!;
    expect(
      diagram.nodes.filter((n) => n.source === "ajout").map((n) => n.label),
    ).toEqual(["Suivi", "Suivi"]);
  });
});
