import {
  type Fetcher,
  createKey,
  findKey,
  gatewayKeyId,
  keyIsAccepted,
  revokeKey,
} from "./gateway";

// Renouvellement d'une clé de passerelle compatible OpenGateLLM (issue 920),
// pour un serveur : clé courante repérée dans `/v1/keys`, et, à moins de
// 30 jours de son échéance, nouvelle clé créée, vérifiée, enregistrée par le
// chemin habituel, puis ancienne clé révoquée. La clé n'apparaît dans aucun
// résultat ni journal.

export const RENEW_BEFORE_DAYS = 30;
const DAY_S = 86_400;
// Sans `expires`, le serveur applique sa durée maximale ; s'il exige une
// durée ou refuse celle-ci, on réessaie plus court.
const FALLBACK_DAYS = [365, 180, 90];

export type RenewFailure = "transient" | "create" | "verify" | "save";

export type RenewOutcome =
  /** Pas une passerelle, ou clé courante non identifiable : rien à faire. */
  | { status: "unsupported" }
  | { status: "no_expiry" }
  | { status: "not_due"; expires: number }
  | { status: "renewed"; expires: number | null; oldRevoked: boolean }
  | { status: "failed"; step: RenewFailure; expires: number | null };

export type RenewDeps = {
  fetcher: Fetcher;
  /**
   * Enregistre la nouvelle clé par le chemin habituel, seulement si la clé
   * enregistrée est toujours `previous` pour cette adresse. Faux sinon.
   */
  save: (next: string, previous: string) => Promise<boolean>;
  /** Millisecondes depuis l'époque Unix. */
  now: () => number;
};

export async function renewKey(
  {
    baseUrl,
    apiKey,
    keyName,
  }: {
    baseUrl: string;
    apiKey: string;
    keyName: string;
  },
  deps: RenewDeps,
): Promise<RenewOutcome> {
  const id = gatewayKeyId(apiKey);
  if (id === null) return { status: "unsupported" };

  const found = await findKey(deps.fetcher, baseUrl, apiKey, id);
  if (found.kind === "transient") {
    return { status: "failed", step: "transient", expires: null };
  }
  if (found.kind !== "found") return { status: "unsupported" };

  const { expires } = found.key;
  if (expires === null) return { status: "no_expiry" };
  const nowS = Math.floor(deps.now() / 1000);
  if (expires - nowS > RENEW_BEFORE_DAYS * DAY_S) {
    return { status: "not_due", expires };
  }

  let created = await createKey(deps.fetcher, baseUrl, apiKey, keyName);
  for (const days of FALLBACK_DAYS) {
    if (created.kind !== "refused") break;
    created = await createKey(
      deps.fetcher,
      baseUrl,
      apiKey,
      keyName,
      nowS + days * DAY_S,
    );
  }
  if (created.kind !== "created") {
    return { status: "failed", step: "create", expires };
  }

  // La nouvelle clé doit servir avant de remplacer l'ancienne ; sinon on la
  // retire et l'ancienne reste.
  const discard = () =>
    revokeKey(deps.fetcher, baseUrl, apiKey, created.id).catch(() => false);
  if (!(await keyIsAccepted(deps.fetcher, baseUrl, created.value))) {
    await discard();
    return { status: "failed", step: "verify", expires };
  }

  let saved = false;
  try {
    saved = await deps.save(created.value, apiKey);
  } catch {
    saved = false;
  }
  if (!saved) {
    await discard();
    return { status: "failed", step: "save", expires };
  }

  const oldRevoked = await revokeKey(
    deps.fetcher,
    baseUrl,
    created.value,
    id,
  ).catch(() => false);
  return { status: "renewed", expires: created.expires, oldRevoked };
}

/** Nom de la nouvelle clé : unique par jour (noms uniques côté serveur). */
export function renewedKeyName(host: string | null, nowMs: number): string {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const machine = host?.trim() || "poste";
  return `Syntheo – ${machine} – ${day}`;
}
