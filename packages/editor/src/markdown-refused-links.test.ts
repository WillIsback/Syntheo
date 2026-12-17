import { describe, expect, it } from "vitest";

import { type JSONContent, md2json, stripRemoteImages } from "./markdown";

// Issue 857 : un lien que markdown-it refuse (javascript:, file:…) reste en
// texte brut « [texte](adresse) ». Dans un contenu généré, seul son texte
// reste, comme dans le rendu en flux.
const generated = (markdown: string) =>
  md2json(markdown, { stripRemoteImages: true });

const texts = (node: JSONContent): string[] => [
  ...(typeof node.text === "string" ? [node.text] : []),
  ...(node.content ?? []).flatMap(texts),
];

describe("md2json, lien refusé dans un contenu généré", () => {
  it("garde le texte seul d'un lien javascript:", () => {
    expect(
      texts(generated("Voir [le tableau de bord](javascript:alert(1)) ici.")),
    ).toEqual(["Voir le tableau de bord ici."]);
  });

  it("garde le texte seul d'un lien file: dans une liste", () => {
    expect(
      texts(generated("- Ouvrir [le plan](file:///plans/plan.pdf)")),
    ).toEqual(["Ouvrir le plan"]);
  });

  it("garde un lien accepté avec son adresse", () => {
    const json = generated("Voir [le site](https://exemple.test/) ici.");
    expect(JSON.stringify(json)).toContain('"href":"https://exemple.test/"');
  });

  it("ne touche pas un lien refusé écrit dans du code", () => {
    expect(texts(generated("`[x](javascript:alert(1))`"))).toEqual([
      "[x](javascript:alert(1))",
    ]);
  });

  it("laisse le lien brut d'une note de l'utilisateur", () => {
    expect(texts(md2json("[x](javascript:alert(1))"))).toEqual([
      "[x](javascript:alert(1))",
    ]);
  });

  // Même borne que le nettoyage des images : linéaire quand la taille double.
  const scrubTime = (text: string) => {
    const doc: JSONContent = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    };
    const runs: number[] = [];
    for (let i = 0; i < 3; i++) {
      const started = performance.now();
      stripRemoteImages(doc);
      runs.push(performance.now() - started);
    }
    return runs.sort((a, b) => a - b)[1];
  };
  it.each([
    ["[", 50_000],
    ["[a](", 20_000],
    ["[a](b(", 20_000],
    ["[a]([b](c)", 10_000],
  ])(
    "nettoie en temps linéaire les répétitions de « %s » (%i puis le double)",
    (motif, count) => {
      const single = scrubTime(motif.repeat(count));
      const double = scrubTime(motif.repeat(count * 2));
      expect(double).toBeLessThan(750);
      expect(double).toBeLessThan(Math.max(3.5 * single, 25));
    },
  );
});
