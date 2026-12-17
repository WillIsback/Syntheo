import { gatewayKeyId } from "./gateway";
import type { RenewOutcome } from "./renew";

// Quand vérifier chaque serveur (issue 920) : au démarrage puis au plus une
// fois par jour, jamais pendant une écoute. Un serveur qui n'est pas une
// passerelle n'est plus interrogé tant que son adresse et sa clé ne changent
// pas. L'état garde l'adresse, l'identifiant de la clé (un nombre), la date
// d'échéance et le nombre d'échecs : jamais la clé.

const DAY_MS = 86_400_000;
const WARN_AFTER_FAILURES = 2;

export type ServerToCheck = {
  type: "llm" | "stt";
  providerId: string;
  baseUrl: string;
  apiKey: string;
};

export type RenewalEntry = {
  baseUrl: string;
  keyId: number | null;
  status: "unsupported" | "ok" | "failing";
  checkedAt: number;
  failures: number;
  /** Échéance de la clé courante, en secondes ; `null` : inconnue ou aucune. */
  expires: number | null;
};

/** Par ligne de serveur (`llm:openai`, `stt:nvidia`…). */
export type RenewalState = Record<string, RenewalEntry>;

export async function runRenewals(
  servers: ServerToCheck[],
  state: RenewalState,
  deps: {
    renew: (server: ServerToCheck) => Promise<RenewOutcome>;
    now: () => number;
    isListening: () => boolean;
  },
): Promise<RenewalState> {
  const next: RenewalState = {};
  for (const server of servers) {
    const row = `${server.type}:${server.providerId}`;
    if (!server.baseUrl.trim() || !server.apiKey.trim()) continue;
    const keyId = gatewayKeyId(server.apiKey);
    const previous = state[row];
    const same =
      previous?.baseUrl === server.baseUrl && previous.keyId === keyId;
    const now = deps.now();

    if (keyId === null) {
      next[row] = {
        baseUrl: server.baseUrl,
        keyId,
        status: "unsupported",
        checkedAt: now,
        failures: 0,
        expires: null,
      };
      continue;
    }
    if (same && previous.status === "unsupported") {
      next[row] = previous;
      continue;
    }
    if (same && now - previous.checkedAt < DAY_MS) {
      next[row] = previous;
      continue;
    }
    // Pendant une écoute, rien ne part : le prochain passage reprendra.
    if (deps.isListening()) {
      if (previous) next[row] = previous;
      continue;
    }

    const outcome = await deps.renew(server);
    const base = { baseUrl: server.baseUrl, keyId, checkedAt: now };
    switch (outcome.status) {
      case "unsupported":
        next[row] = {
          ...base,
          status: "unsupported",
          failures: 0,
          expires: null,
        };
        break;
      case "no_expiry":
        next[row] = { ...base, status: "ok", failures: 0, expires: null };
        break;
      case "not_due":
      case "renewed":
        next[row] = {
          ...base,
          status: "ok",
          failures: 0,
          expires: outcome.expires,
        };
        break;
      case "failed":
        next[row] = {
          ...base,
          status: "failing",
          failures: (same ? previous.failures : 0) + 1,
          expires: outcome.expires ?? (same ? previous.expires : null),
        };
        break;
    }
  }
  return next;
}

/** Serveur dont le renouvellement échoue de façon répétée, pour le bandeau. */
export function expiringServer(
  state: RenewalState,
): { type: "llm" | "stt"; expires: number } | null {
  for (const [row, entry] of Object.entries(state)) {
    if (
      entry.status === "failing" &&
      entry.failures >= WARN_AFTER_FAILURES &&
      entry.expires !== null
    ) {
      return {
        type: row.startsWith("stt:") ? "stt" : "llm",
        expires: entry.expires,
      };
    }
  }
  return null;
}

const STORAGE_KEY = "syntheo:key-renewal";

/** État du poste (stockage local de la fenêtre) ; vide s'il est illisible. */
export function loadRenewalState(): RenewalState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as RenewalState)
      : {};
  } catch {
    return {};
  }
}

export function saveRenewalState(state: RenewalState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Stockage indisponible : le prochain démarrage vérifiera à nouveau.
  }
}
