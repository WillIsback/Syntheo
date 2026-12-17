import { type ServerKind, useServerConnection } from "./server-connection";

// Serveur sans clé enregistrée (issues 939 et 943) : par exemple imposé par
// la politique avant le dépôt de la clé. Rien ne dit sans l'interroger s'il
// en exige une ; un serveur interne peut s'en passer. La sonde de connexion
// (GET /v1/models, celle de « Tester la connexion ») part donc seule, sans
// clé. Tant qu'elle n'a pas répondu, rien d'autre ne part vers ce serveur :
// ni synthèse, ni chat, ni écoute, ni import, ni dictée. Si le serveur la
// refuse (401/403), la clé manque. Une autre réponse (200, serveur
// injoignable…) laisse la connexion telle quelle. La dernière réponse reste
// valable pendant une nouvelle sonde. Commun à la synthèse et à la
// transcription.

/** Réponse de la sonde, réduite à des valeurs simples. */
export type KeylessProbe = {
  /** Adresse sondée : seule une connexion vers elle est concernée. */
  baseUrl: string;
  /** Le serveur a refusé la sonde sans clé (401/403). */
  refused: boolean;
  /** La sonde a répondu au moins une fois (réponse ou erreur). */
  settled: boolean;
};

/** `open` : la connexion peut servir ; `pending` : attendre la sonde ;
 * `key_missing` : le serveur exige une clé. */
export type KeylessGate = "open" | "pending" | "key_missing";

export function keylessServerGate(
  server: { baseUrl: string; apiKey: string },
  probe: KeylessProbe,
): KeylessGate {
  if (server.apiKey || server.baseUrl !== probe.baseUrl) return "open";
  if (probe.refused) return "key_missing";
  if (!probe.settled) return "pending";
  return "open";
}

/** Sonde partagée du serveur `kind` (une seule requête par adresse et clé). */
export function useKeylessProbe(kind: ServerKind): KeylessProbe {
  const { baseUrl, lastProbe, probeSettled } = useServerConnection(kind);
  return {
    baseUrl,
    refused: lastProbe?.ok === false && lastProbe.reason === "unauthorized",
    settled: probeSettled,
  };
}
