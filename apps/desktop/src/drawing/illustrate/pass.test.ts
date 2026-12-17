import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it } from "vitest";

import { illustrateSummary, tabulateSummary, tableMarkdown } from "./pass";

// Lot 11, « Illustrer » (spec § 11.3, #966) : un schéma ou un tableau tiré
// de la seule synthèse, sans croquis. Tout est « ajout » : rien n'est dessiné.
const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function scripted(replies: string[]) {
  const calls: LanguageModelV3CallOptions[] = [];
  let turn = 0;
  const model = new MockLanguageModelV3({
    doGenerate: (options) => {
      calls.push(options);
      const text = replies[Math.min(turn++, replies.length - 1)]!;
      return Promise.resolve({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      });
    },
  });
  return { model, calls };
}

const SUMMARY =
  "## Décisions\n- Le pilote démarre le 3 février avec deux services.\n## Actions\n- Claire installe les postes.\n- Marc relit chaque synthèse avant envoi.";

const promptOf = (call: LanguageModelV3CallOptions) =>
  JSON.stringify(call.prompt);

describe("schéma tiré de la synthèse", () => {
  it("donne un schéma réparé dont tout est proposé par Syntheo", async () => {
    const { model, calls } = scripted([
      JSON.stringify({
        type: "processus",
        title: "Pilote",
        direction: "droite",
        nodes: [
          {
            id: "postes",
            label: "Installer les postes",
            person: "Claire",
            source: "croquis",
          },
          { id: "Relecture", label: "Relire la synthèse", person: "Marc" },
        ],
        links: [{ from: "postes", to: "Relecture" }],
      }),
    ]);
    const diagram = await illustrateSummary({
      model,
      providerId: "custom",
      summary: SUMMARY,
      language: "fr",
    });
    expect(diagram?.type).toBe("processus");
    expect(diagram?.nodes.map((n) => [n.label, n.source])).toEqual([
      ["Installer les postes", "ajout"],
      ["Relire la synthèse", "ajout"],
    ]);
    expect(diagram?.links).toEqual([
      expect.objectContaining({
        from: "postes",
        to: "relecture",
        source: "ajout",
      }),
    ]);
    const prompt = promptOf(calls[0]!);
    expect(prompt).toContain("Marc relit chaque synthèse");
    expect(prompt).toContain("fr");
  });

  // Vérification à l'œil (banc réel, 2 synthèses fictives) : un processus
  // à plusieurs groupes se met mal en page (groupes chevauchés, détachés du
  // titre). Un processus est une chaîne, sans groupe.
  it("retire les groupes d'un processus", async () => {
    const { model } = scripted([
      JSON.stringify({
        type: "processus",
        groups: [{ id: "budget", label: "Budget" }],
        nodes: [
          { id: "a", label: "Préparer le sol", group: "budget" },
          { id: "b", label: "Semer" },
        ],
        links: [{ from: "a", to: "b" }],
      }),
    ]);
    const diagram = await illustrateSummary({
      model,
      providerId: "custom",
      summary: SUMMARY,
    });
    expect(diagram?.groups).toEqual([]);
    expect(diagram?.nodes.every((n) => !n.group)).toBe(true);
  });

  it("transmet la consigne et le type demandés", async () => {
    const { model, calls } = scripted([
      JSON.stringify({ type: "flux", nodes: [{ id: "a", label: "A" }] }),
    ]);
    await illustrateSummary({
      model,
      providerId: "custom",
      summary: SUMMARY,
      instruction: "Seulement les actions",
      type: "organigramme",
    });
    const prompt = promptOf(calls[0]!);
    expect(prompt).toContain("Seulement les actions");
    expect(prompt).toContain("organigramme");
  });

  it("rend null sur une réponse illisible, après une nouvelle demande", async () => {
    const { model, calls } = scripted(["pas de JSON", "toujours pas"]);
    expect(
      await illustrateSummary({
        model,
        providerId: "custom",
        summary: SUMMARY,
      }),
    ).toBeNull();
    // Deux demandes, chacune relancée une fois par generateStructured.
    expect(calls).toHaveLength(4);
  });

  it("ne demande rien pour une synthèse vide", async () => {
    const { model, calls } = scripted(["{}"]);
    expect(
      await illustrateSummary({ model, providerId: "custom", summary: "  " }),
    ).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe("tableau tiré de la synthèse", () => {
  it("rend un tableau Markdown de colonnes et de lignes", async () => {
    const { model } = scripted([
      JSON.stringify({
        columns: ["Action", "Responsable"],
        rows: [
          ["Installer les postes", "Claire"],
          ["Relire | envoyer", "Marc", "en trop"],
          ["", ""],
        ],
      }),
    ]);
    const markdown = await tabulateSummary({
      model,
      providerId: "custom",
      summary: SUMMARY,
    });
    expect(markdown).toBe(
      [
        "| Action | Responsable |",
        "| --- | --- |",
        "| Installer les postes | Claire |",
        "| Relire \\| envoyer | Marc |",
      ].join("\n"),
    );
  });

  it("complète les lignes courtes et refuse un tableau sans ligne", () => {
    expect(tableMarkdown({ columns: ["A", "B"], rows: [["x"]] })).toBe(
      "| A | B |\n| --- | --- |\n| x |  |",
    );
    expect(tableMarkdown({ columns: ["A"], rows: [] })).toBeNull();
    expect(tableMarkdown({ columns: [], rows: [["x"]] })).toBeNull();
  });
});

// CodeQL (js/incomplete-sanitization) : la barre oblique inverse est
// échappée avant la barre verticale ; sinon « a\|b » donnait « a\\|b »,
// où la barre verticale ferme la cellule.
describe("cellules du tableau Markdown", () => {
  // Cellules d'une ligne GFM : une barre verticale précédée d'un nombre
  // impair de barres obliques inverses est échappée.
  const cells = (line: string) => {
    const out: string[] = [];
    let current = "";
    let slashes = 0;
    for (const ch of line.slice(1, -1)) {
      if (ch === "|" && slashes % 2 === 0) {
        out.push(current);
        current = "";
      } else current += ch;
      slashes = ch === "\\" ? slashes + 1 : 0;
    }
    out.push(current);
    return out;
  };

  it("garde trois colonnes avec \\, | et \\| dans les cellules", () => {
    const table = tableMarkdown({
      columns: ["Chemin", "Choix", "Mêlé"],
      rows: [["C:\\dossier\\", "oui | non", "a\\|b"]],
    })!;
    const lines = table.split("\n");
    expect(lines.map((line) => cells(line).length)).toEqual([3, 3, 3]);
  });
});
