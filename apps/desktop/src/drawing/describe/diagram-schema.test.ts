import { describe, expect, it } from "vitest";
import { z } from "zod";

import { diagramDraftSchema } from "./diagram-schema";
import { repairDiagram } from "./repair";

// Banc du lot 4 : 9 réponses sur 20 refusées au premier essai pour une
// valeur hors liste (`kind`), un champ à null ou une liste absente, que la
// réparation sait traiter. Le brouillon les accepte.
describe("brouillon du modèle", () => {
  it("accepte les écarts que la réparation corrige", () => {
    const parsed = diagramDraftSchema.safeParse({
      type: "flux",
      direction: "droite",
      nodes: [
        {
          id: "a",
          label: "A",
          kind: "rectangle",
          group: null,
          weight: null,
          icon: "fusée",
          source: "croquis",
        },
        { id: "b", label: "B", source: "croquis" },
      ],
      links: [
        { from: "a", to: "b", stroke: "tirets", label: null, source: "ajout" },
      ],
    });
    expect(parsed.success).toBe(true);
    const diagram = repairDiagram(parsed.data!);
    expect(diagram?.nodes[0]).toEqual({
      id: "a",
      label: "A",
      source: "croquis",
    });
    expect(diagram?.links[0]).toEqual({ from: "a", to: "b", source: "ajout" });
    expect(diagram?.title).toBe("");
    expect(diagram?.groups).toEqual([]);
  });

  it("garde un schéma JSON qui guide le modèle", () => {
    const json = JSON.stringify(
      z.toJSONSchema(diagramDraftSchema, { io: "input" }),
    );
    expect(json).toContain('"processus"');
    expect(json).toContain('"note"');
  });
});
