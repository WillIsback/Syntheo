import { validateProviderBaseUrl } from "@syntheo/provider-validation";

// API des clés d'une passerelle compatible OpenGateLLM (issue 920) :
// `GET/POST /v1/keys`, `DELETE /v1/keys/{id}`. Aucun nom de fournisseur
// dans l'application : on parle de « votre serveur ».
//
// La clé d'une telle passerelle est « sk- » suivi d'un JWT dont la charge
// porte `token_id`, l'identifiant de la clé dans `/v1/keys`. On lit cette
// charge sans vérifier la signature (secret du serveur) : elle sert
// seulement à reconnaître la clé courante dans la liste. Une clé d'une autre
// forme (OpenAI, Mistral…) n'est jamais envoyée vers `/v1/keys`.

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export type GatewayKey = {
  id: number;
  /** Secondes depuis l'époque Unix ; `null` : la clé n'expire pas. */
  expires: number | null;
  revoked: boolean;
};

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const TIMEOUT_MS = 15_000;

/** Identifiant de la clé dans sa passerelle, ou `null`. */
export function gatewayKeyId(apiKey: string): number | null {
  const match = /^sk-[\w-]+\.([\w-]+)\.[\w-]+$/.exec(apiKey.trim());
  if (!match) return null;
  try {
    const claims: unknown = JSON.parse(decodeBase64Url(match[1]!));
    const id =
      claims && typeof claims === "object"
        ? (claims as Record<string, unknown>).token_id
        : undefined;
    return typeof id === "number" && Number.isSafeInteger(id) && id > 0
      ? id
      : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(part: string): string {
  const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "===".slice((base64.length + 3) % 4);
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/**
 * Racine `/v1` de l'API, d'après l'adresse enregistrée (même règle que la
 * sonde : `/realtime` retiré, `/v1` ajouté à une adresse racine). Jamais
 * d'autre hôte que celui de l'adresse.
 */
export function apiRoot(baseUrl: string): string {
  const url = validateProviderBaseUrl(baseUrl.trim());
  const base = url
    .toString()
    .replace(/\/+$/, "")
    .replace(/\/realtime$/, "");
  return /\/v1$/.test(base) ? base : `${base}/v1`;
}

type Call =
  | { kind: "response"; status: number; body: unknown }
  | { kind: "network" };

async function call(
  fetcher: Fetcher,
  url: string,
  apiKey: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Call> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetcher(url, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { kind: "response", status: response.status, body };
  } catch {
    return { kind: "network" };
  } finally {
    clearTimeout(timer);
  }
}

/** Erreur passagère : le serveur répondra peut-être plus tard. */
function isTransient(result: Call): boolean {
  return (
    result.kind === "network" || result.status === 429 || result.status >= 500
  );
}

function parseKey(value: unknown): GatewayKey | null {
  if (!value || typeof value !== "object") return null;
  const entry = value as Record<string, unknown>;
  if (typeof entry.id !== "number") return null;
  const expires = typeof entry.expires === "number" ? entry.expires : null;
  return { id: entry.id, expires, revoked: entry.revoked === true };
}

export type FindKeyResult =
  | { kind: "found"; key: GatewayKey }
  /** Liste lue, clé courante absente : on ne l'identifie pas sûrement. */
  | { kind: "absent" }
  /** Pas une passerelle : autre réponse qu'une liste de clés. */
  | { kind: "unsupported" }
  | { kind: "transient" };

/** Cherche la clé `id` dans `GET /v1/keys`, page par page. */
export async function findKey(
  fetcher: Fetcher,
  baseUrl: string,
  apiKey: string,
  id: number,
): Promise<FindKeyResult> {
  const root = apiRoot(baseUrl);
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const offset = page * PAGE_SIZE;
    const result = await call(
      fetcher,
      `${root}/keys?offset=${offset}&limit=${PAGE_SIZE}`,
      apiKey,
    );
    if (isTransient(result)) return { kind: "transient" };
    if (result.kind !== "response" || result.status !== 200) {
      return { kind: "unsupported" };
    }
    const body = result.body as Record<string, unknown> | null;
    if (!body || !Array.isArray(body.data)) return { kind: "unsupported" };
    const keys = body.data.map(parseKey);
    if (keys.some((key) => key === null)) return { kind: "unsupported" };
    const found = (keys as GatewayKey[]).find((key) => key.id === id);
    if (found) return { kind: "found", key: found };
    const total = typeof body.total === "number" ? body.total : 0;
    if (keys.length < PAGE_SIZE || offset + keys.length >= total) break;
  }
  return { kind: "absent" };
}

export type CreateKeyResult =
  | { kind: "created"; id: number; value: string; expires: number | null }
  /** 400 ou 422 : durée ou nom refusés, un autre essai peut passer. */
  | { kind: "refused" }
  | { kind: "failed" };

/** `POST /v1/keys` ; sans `expires`, le serveur applique sa durée maximale. */
export async function createKey(
  fetcher: Fetcher,
  baseUrl: string,
  apiKey: string,
  name: string,
  expires?: number,
): Promise<CreateKeyResult> {
  const result = await call(fetcher, `${apiRoot(baseUrl)}/keys`, apiKey, {
    method: "POST",
    body: expires === undefined ? { name } : { name, expires },
  });
  if (result.kind !== "response") return { kind: "failed" };
  if (result.status === 400 || result.status === 422) {
    return { kind: "refused" };
  }
  if (result.status !== 200 && result.status !== 201) return { kind: "failed" };
  const body = result.body as Record<string, unknown> | null;
  const key = parseKey(body);
  const value = body?.value;
  if (!key || typeof value !== "string" || !value.startsWith("sk-")) {
    return { kind: "failed" };
  }
  return { kind: "created", id: key.id, value, expires: key.expires };
}

/** `DELETE /v1/keys/{id}` : vrai si la clé est révoquée. */
export async function revokeKey(
  fetcher: Fetcher,
  baseUrl: string,
  apiKey: string,
  id: number,
): Promise<boolean> {
  const result = await call(fetcher, `${apiRoot(baseUrl)}/keys/${id}`, apiKey, {
    method: "DELETE",
  });
  return (
    result.kind === "response" && result.status >= 200 && result.status < 300
  );
}

/** `GET /v1/models` avec cette clé : vrai si le serveur l'accepte. */
export async function keyIsAccepted(
  fetcher: Fetcher,
  baseUrl: string,
  apiKey: string,
): Promise<boolean> {
  const result = await call(fetcher, `${apiRoot(baseUrl)}/models`, apiKey);
  return result.kind === "response" && result.status === 200;
}
