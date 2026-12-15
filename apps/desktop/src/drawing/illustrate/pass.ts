// « Illustrer » (spec § 11.3, lot 11, issue 966) : un schéma ou un tableau tiré
// de la seule synthèse, sans croquis. Même chaîne que la mise au propre
// (réparation, mise en page, styles), mais la couche 1 vient du modèle et
// tout y est « ajout » : rien n'a été dessiné. Une requête, raisonnement bas,
// 120 s au plus, une nouvelle demande si la réponse n'est pas lisible.
import type { LanguageModel } from "ai";
import { z } from "zod";

import {
  type Diagram,
  diagramDraftSchema,
  type DiagramType,
} from "../describe/diagram-schema";
import { repairDiagram } from "../describe/repair";

import { reasoningProviderOptions } from "~/ai/reasoning-effort";
import {
  generateStructured,
  StructuredOutputError,
} from "~/ai/structured-output";

export const ILLUSTRATE_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_TOKENS = 4000;
const TEMPERATURE = 0.5;
const ATTEMPTS = 2;
const MAX_COLUMNS = 6;
const MAX_ROWS = 30;

export const ILLUSTRATE_DIAGRAM_INSTRUCTIONS = `You turn a meeting summary into one diagram. Use only what the summary says: never invent a step, a person, a date or a figure. Answer with one JSON object:
{"type": "processus" | "organigramme" | "flux", "title": string, "direction": "droite" | "bas", "groups": [{"id": string, "label": string}], "nodes": [{"id": string, "label": string, "sub"?: string, "person"?: string, "group"?: string, "kind"?: "box" | "circle" | "note"}], "links": [{"from": string, "to": string, "label"?: string}]}
- "processus": one chain of steps in order, each linked to the next, no groups. "organigramme": who leads or depends on whom, direction "bas". "flux": what goes between people, teams or tools; groups only here, at most 3.
- Pick the one thing the summary is mostly about (the decided steps, the actions and their owners, or the people involved) and leave the rest out.
- At most 8 nodes. A label is 2 to 4 words; a date, a figure or a detail goes in "sub", an owner in "person".
- Write in the language given. Ids are short lowercase words joined by hyphens.`;

export const ILLUSTRATE_TABLE_INSTRUCTIONS = `You turn a meeting summary into one table. Use only what the summary says: never invent a row, a person, a date or a figure. Answer with one JSON object:
{"columns": string[], "rows": string[][]}
- Pick what the summary holds most: decisions, actions with their owner and due date, or key figures.
- 2 to ${MAX_COLUMNS} short column names; one row per item, cells in column order, an empty string when the summary does not say.
- At most ${MAX_ROWS} rows. Write in the language given.`;

export const tableSchema = z.object({
  columns: z.array(z.string()).catch([]),
  rows: z.array(z.array(z.string().catch(""))).catch([]),
});
export type SummaryTable = z.infer<typeof tableSchema>;

type PassInput = {
  model: LanguageModel;
  providerId: string;
  /** Synthèse en Markdown. */
  summary: string;
  /** Langue de la synthèse (code). */
  language?: string;
  /** Consigne de l'utilisateur, à « Régénérer avec une consigne… ». */
  instruction?: string;
  signal?: AbortSignal;
};

function buildPrompt(input: PassInput, extra: string[] = []): string {
  const parts = [
    input.language ? `Language: ${input.language}` : "",
    ...extra,
    input.instruction?.trim()
      ? `User instruction (follow it): ${input.instruction.trim()}`
      : "",
    `Meeting summary:\n${input.summary.trim()}`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

async function ask<T>(
  input: PassInput,
  instructions: string,
  prompt: string,
  schema: z.ZodType<T>,
): Promise<T | null> {
  input.signal?.throwIfAborted();
  const deadline = Date.now() + ILLUSTRATE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new DOMException("timeout", "TimeoutError")),
    ILLUSTRATE_TIMEOUT_MS,
  );
  const forward = () => controller.abort(input.signal?.reason);
  input.signal?.addEventListener("abort", forward, { once: true });
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return null;
      try {
        return await generateStructured({
          model: input.model,
          instructions,
          prompt,
          schema,
          maxOutputTokens: MAX_OUTPUT_TOKENS,
          maxRetries: 0,
          timeoutMs: remaining,
          abortSignal: controller.signal,
          providerOptions:
            reasoningProviderOptions(input.providerId, "", "low") ?? undefined,
          temperature: TEMPERATURE,
        });
      } catch (error) {
        if (input.signal?.aborted) throw error;
        console.warn("[drawing] illustration failed", error);
        if (!(error instanceof StructuredOutputError)) return null;
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", forward);
  }
}

/** Schéma de la synthèse, tout en « ajout » ; `null` : rien d'utilisable. */
export async function illustrateSummary(
  input: PassInput & { type?: DiagramType },
): Promise<Diagram | null> {
  if (!input.summary.trim()) return null;
  const prompt = buildPrompt(
    input,
    input.type ? [`Diagram type (required): ${input.type}`] : [],
  );
  const draft = await ask(
    input,
    ILLUSTRATE_DIAGRAM_INSTRUCTIONS,
    prompt,
    diagramDraftSchema,
  );
  if (!draft) return null;
  const type = input.type ?? draft.type;
  // Un processus est une chaîne : ses groupes se mettent mal en page.
  const chain = type === "processus";
  return repairDiagram({
    ...draft,
    type,
    groups: chain ? [] : draft.groups,
    nodes: draft.nodes.map((node) => ({
      ...node,
      ...(chain ? { group: undefined } : {}),
      source: "ajout",
    })),
    links: draft.links.map((link) => ({ ...link, source: "ajout" })),
  });
}

// La barre oblique inverse d'abord, puis la barre verticale : « a\|b »
// reste une seule cellule (CodeQL, js/incomplete-sanitization).
const cell = (value: string) =>
  value
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");

/** Tableau Markdown ; `null` sans colonne ou sans ligne remplie. */
export function tableMarkdown(table: SummaryTable): string | null {
  const columns = table.columns.map(cell).filter(Boolean).slice(0, MAX_COLUMNS);
  if (!columns.length) return null;
  const rows = table.rows
    .map((row) => columns.map((_, i) => cell(row[i] ?? "")))
    .filter((row) => row.some(Boolean))
    .slice(0, MAX_ROWS);
  if (!rows.length) return null;
  const line = (values: string[]) => `| ${values.join(" | ")} |`;
  return [
    line(columns),
    line(columns.map(() => "---")),
    ...rows.map(line),
  ].join("\n");
}

/** Tableau de la synthèse en Markdown ; `null` : rien d'utilisable. */
export async function tabulateSummary(
  input: PassInput,
): Promise<string | null> {
  if (!input.summary.trim()) return null;
  const table = await ask(
    input,
    ILLUSTRATE_TABLE_INSTRUCTIONS,
    buildPrompt(input),
    tableSchema,
  );
  return table ? tableMarkdown(table) : null;
}
