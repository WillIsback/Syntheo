import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { wrapLanguageModel } from "ai";
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import type { Diagram } from "../diagram-schema";
import { cleanUpSketch } from "../pass";
import { BENCH_CASES } from "./cases";

// Banc réel de la passe « mise au propre » (spec § 10, lot 4), ignoré par
// défaut : il ne tourne que si SYNTHEO_DESSIN_BENCH_OUT désigne le fichier
// de résultats. Serveur compatible OpenAI pris dans l'environnement
// (VLLM_BASE_URL, VLLM_API_KEY), jamais écrit dans les résultats ; modèle
// de discussion nommé par SYNTHEO_DESSIN_BENCH_MODEL.

const OUT = process.env.SYNTHEO_DESSIN_BENCH_OUT;
const RUNS = Number(process.env.SYNTHEO_DESSIN_BENCH_RUNS ?? "1");
// Cas à passer (identifiants séparés par des virgules) ; tous par défaut.
const ONLY = process.env.SYNTHEO_DESSIN_BENCH_CASES?.split(",").filter(Boolean);
const CASES = ONLY?.length
  ? BENCH_CASES.filter((c) => ONLY.includes(c.id))
  : BENCH_CASES;
const PROVIDER = "bench";

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function texts(diagram: Diagram) {
  return [
    diagram.title,
    ...diagram.groups.map((g) => g.label),
    ...diagram.nodes.flatMap((n) => [n.label, n.sub ?? "", n.person ?? ""]),
    ...diagram.links.map((l) => l.label ?? ""),
  ].map(fold);
}

function added(diagram: Diagram) {
  return [
    ...diagram.nodes
      .filter((n) => n.source === "ajout")
      .map((n) => [n.label, n.sub, n.person].filter(Boolean).join(" / ")),
    ...diagram.links
      .filter((l) => l.source === "ajout")
      .map((l) => `${l.from} → ${l.to}${l.label ? ` « ${l.label} »` : ""}`),
  ];
}

describe.skipIf(!OUT)("banc réel de la passe « mise au propre »", () => {
  it(
    "passe les croquis fictifs",
    async () => {
      const baseURL = process.env.VLLM_BASE_URL!;
      const apiKey = process.env.VLLM_API_KEY!;
      // Le serveur sert aussi des modèles d'embeddings : nommer le modèle.
      const id = process.env.SYNTHEO_DESSIN_BENCH_MODEL;
      if (!id) throw new Error("SYNTHEO_DESSIN_BENCH_MODEL is required");
      const provider = createOpenAICompatible({
        name: PROVIDER,
        baseURL,
        apiKey,
      });
      const results: unknown[] = [];

      for (const bench of CASES) {
        for (let run = 1; run <= RUNS; run++) {
          const usage = { input: 0, output: 0, calls: 0 };
          const model = wrapLanguageModel({
            model: provider.chatModel(id),
            middleware: {
              specificationVersion: "v3",
              wrapGenerate: async ({ doGenerate }) => {
                const result = await doGenerate();
                usage.calls++;
                usage.input += result.usage.inputTokens.total ?? 0;
                usage.output += result.usage.outputTokens.total ?? 0;
                return result;
              },
            },
          });
          const start = performance.now();
          const diagram = await cleanUpSketch({
            model,
            providerId: PROVIDER,
            scene: bench.scene,
            note: bench.note,
            transcript: bench.transcript,
          });
          const ms = Math.round(performance.now() - start);
          const all = diagram ? texts(diagram) : [];
          const additions = diagram ? added(diagram) : [];
          results.push({
            case: bench.id,
            run,
            model: id,
            ms,
            usage,
            ok: diagram !== null,
            type: diagram?.type ?? null,
            typeOk: diagram?.type === bench.expect.type,
            drawnMissing: bench.expect.drawn.filter(
              (word) => !all.some((t) => t.includes(fold(word))),
            ),
            addedExpected: bench.expect.added ?? null,
            // Issue 963 : le fait de la transcription vient en détail d'un
            // élément dessiné, jamais en nœud ajouté.
            addedOk: bench.expect.added
              ? all.some((t) => t.includes(fold(bench.expect.added!)))
              : null,
            nodes: diagram?.nodes.length ?? 0,
            additions,
            groupsMissing: Object.entries(bench.expect.groups ?? {}).flatMap(
              ([group, members]) => {
                const g = diagram?.groups.find((x) =>
                  fold(x.label).includes(fold(group)),
                );
                return members
                  .filter(
                    (m) =>
                      !g ||
                      !diagram!.nodes.some(
                        (n) =>
                          n.group === g.id &&
                          // Deux noms dans une boîte : le second en détail.
                          fold(`${n.label} ${n.sub ?? ""}`).includes(fold(m)),
                      ),
                  )
                  .map((m) => `${group}/${m}`);
              },
            ),
            diagram,
          });
          writeFileSync(OUT!, JSON.stringify(results, null, 2));
        }
      }
      expect(results).toHaveLength(CASES.length * RUNS);
    },
    60 * 60 * 1000,
  );
});
