import {
  answerText,
  bearerHeaders,
  type Fetcher,
  sendWithTimeout,
} from "./chat-probe";

import { providerFetch } from "~/ai/provider-fetch";

// Phrase de test : avant de retenir un modèle pour la synthèse, Syntheo lui
// demande une vraie génération courte. Un modèle de transcription ou
// d'embedding annoncé par une passerelle échoue ici, alors que `/models` le
// liste. La requête ne part que vers le serveur configuré et ne contient
// aucune donnée de l'utilisateur.

export type WritingProbeFailure =
  | "rate_limited"
  | "unavailable"
  | "timeout"
  | "no_text"
  | "refused"
  | "unauthorized"
  | "unreachable";

export const WRITING_PROBE_MAX_TOKENS = 256;
export const WRITING_PROBE_TIMEOUT_MS = 30_000;
export const WRITING_PROBE_PROMPT =
  "Answer with one short sentence: are you ready to write meeting summaries?";

// Messages d'un serveur qui refuse la génération pour ce modèle (vLLM,
// passerelles, NeMo…), y compris sous un 500.
const WRITING_REFUSAL_RE =
  /does not support (?:the )?chat|not a chat model|chat completions? (?:api )?(?:is )?not supported|unsupported (?:task|endpoint|model type)|is not a (?:text[- ]generation|generative|language) model|transcription model|embedding model/i;

export async function probeWritingModel(
  {
    baseUrl,
    apiKey,
    model,
  }: { baseUrl: string; apiKey: string; model: string },
  {
    fetcher = providerFetch as Fetcher,
    signal,
    timeoutMs = WRITING_PROBE_TIMEOUT_MS,
  }: { fetcher?: Fetcher; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<
  { ok: true; text: string } | { ok: false; reason: WritingProbeFailure }
> {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const outcome = await sendWithTimeout(
    fetcher,
    `${base}/chat/completions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...bearerHeaders(apiKey) },
      body: JSON.stringify({
        model: model.trim(),
        // Pas de `temperature` : certains modèles qui raisonnent la refusent.
        max_tokens: WRITING_PROBE_MAX_TOKENS,
        stream: false,
        messages: [{ role: "user", content: WRITING_PROBE_PROMPT }],
      }),
    },
    timeoutMs,
    signal,
  );
  if (outcome.kind === "timeout") return { ok: false, reason: "timeout" };
  if (outcome.kind === "network") return { ok: false, reason: "unreachable" };

  const { response } = outcome;
  const body = await response.text().catch(() => "");
  if (response.ok) {
    const text = answerText(body).trim();
    return text ? { ok: true, text } : { ok: false, reason: "no_text" };
  }
  return { ok: false, reason: failureOf(response.status, body) };
}

function failureOf(status: number, body: string): WritingProbeFailure {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 429) return "rate_limited";
  if (status === 408) return "timeout";
  if (status === 502 || status === 503 || status === 504) return "unavailable";
  if (status === 500) {
    return WRITING_REFUSAL_RE.test(body) ? "refused" : "unavailable";
  }
  if (status >= 400 && status < 500) return "refused";
  return "unavailable";
}
