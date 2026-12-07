// Briques communes aux sondes qui interrogent le serveur de synthèse par
// `chat/completions` : lecture des images (image-input.ts) et phrase de test
// (writing-probe.ts).

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type SendOutcome =
  | { kind: "response"; response: Response }
  | { kind: "timeout" }
  | { kind: "network" };

/**
 * Envoie la requête avec un délai. `timeout` seulement quand ce délai
 * expire ; une exception, ou l'abandon par le `signal` de l'appelant, rend
 * `network`.
 */
export async function sendWithTimeout(
  fetcher: Fetcher,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<SendOutcome> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal });
    return { kind: "response", response };
  } catch {
    return timedOut && !signal?.aborted
      ? { kind: "timeout" }
      : { kind: "network" };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

/**
 * Texte d'une réponse chat/completions : le contenu du message. Le
 * raisonnement que certains serveurs renvoient à part (`reasoning_content`,
 * `reasoning`) n'est lu que si le contenu est vide, pour un modèle coupé avant
 * sa réponse finale.
 */
export function answerText(body: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return "";
  }
  const message = (
    parsed as { choices?: Array<{ message?: Record<string, unknown> }> } | null
  )?.choices?.[0]?.message;
  if (!message) return "";
  const text = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (!Array.isArray(value)) return "";
    return value
      .map((part) => (part as { text?: unknown } | null)?.text)
      .filter((part): part is string => typeof part === "string")
      .join("\n");
  };
  for (const field of [
    message.content,
    message.reasoning_content,
    message.reasoning,
  ]) {
    const found = text(field);
    if (found.trim()) return found;
  }
  return "";
}

export function bearerHeaders(apiKey: string): Record<string, string> {
  const key = apiKey.trim();
  return key ? { Authorization: `Bearer ${key}` } : {};
}
