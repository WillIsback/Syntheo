import { hostname } from "@tauri-apps/plugin-os";

import { renewKey, renewedKeyName } from "./renew";
import {
  type ServerToCheck,
  expiringServer,
  loadRenewalState,
  runRenewals,
  saveRenewalState,
} from "./schedule";
import { useKeyRenewal } from "./store";

import { providerFetch } from "~/ai/provider-fetch";
import { liveQueryClient } from "~/db";
import { loadIntelligenceBlocked } from "~/settings/managed";
import { getStoredAiProvider, setAiProvider } from "~/settings/providers";
import { listenerStore } from "~/store/zustand/listener/instance";

// Renouvellement automatique des clés de serveur (issue 920), branché au
// démarrage de la fenêtre principale : premier passage après 30 s, puis
// toutes les 3 h ; le calendrier (schedule.ts) limite chaque serveur à une
// vérification par jour.

const FIRST_CHECK_MS = 30_000;
const EVERY_MS = 3 * 3_600_000;

/** Serveurs enregistrés, synthèse et transcription, chacun avec sa clé. */
async function loadServers(): Promise<ServerToCheck[]> {
  const rows = await liveQueryClient.execute<{ id: string }>(
    `SELECT id FROM app_settings WHERE id LIKE 'ai_provider:%' ORDER BY id`,
  );
  // Synthèse coupée par l'administration : aucune demande au serveur LLM.
  const llmBlocked = await loadIntelligenceBlocked();
  const servers: ServerToCheck[] = [];
  for (const { id } of rows) {
    const match = /^ai_provider:(llm|stt):(.+)$/.exec(id);
    if (!match) continue;
    const type = match[1] as "llm" | "stt";
    const providerId = match[2]!;
    if (type === "llm" && llmBlocked) continue;
    const stored = await getStoredAiProvider(type, providerId);
    if (!stored) continue;
    servers.push({
      type,
      providerId,
      baseUrl: String(stored.base_url ?? ""),
      apiKey: String(stored.api_key ?? "").trim(),
    });
  }
  return servers;
}

/**
 * Écrit la nouvelle clé par le chemin habituel (`setAiProvider`), seulement
 * si l'adresse et la clé enregistrées n'ont pas changé pendant le
 * renouvellement.
 */
async function saveRenewedKey(
  server: ServerToCheck,
  next: string,
  previous: string,
): Promise<boolean> {
  const stored = await getStoredAiProvider(server.type, server.providerId);
  if (
    String(stored?.api_key ?? "").trim() !== previous ||
    String(stored?.base_url ?? "") !== server.baseUrl
  ) {
    return false;
  }
  await setAiProvider(server.type, server.providerId, { api_key: next });
  return true;
}

function isListening(): boolean {
  const status = listenerStore.getState().live.status;
  return status === "active" || status === "finalizing";
}

export function startKeyRenewal({
  onSaved,
}: {
  onSaved: (type: "llm" | "stt") => void;
}): () => void {
  let running = false;
  const check = async () => {
    if (running) return;
    running = true;
    try {
      const host = await hostname().catch(() => null);
      const next = await runRenewals(await loadServers(), loadRenewalState(), {
        now: Date.now,
        isListening,
        renew: (server) =>
          renewKey(
            {
              baseUrl: server.baseUrl,
              apiKey: server.apiKey,
              keyName: renewedKeyName(host, Date.now()),
            },
            {
              fetcher: providerFetch,
              now: Date.now,
              save: async (key, previous) => {
                const saved = await saveRenewedKey(server, key, previous);
                if (saved) onSaved(server.type);
                return saved;
              },
            },
          ),
      });
      saveRenewalState(next);
      useKeyRenewal.setState({ expiring: expiringServer(next) });
    } catch (error) {
      // Jamais l'erreur elle-même : elle pourrait citer une requête.
      console.warn(
        "[key-renewal] check failed",
        error instanceof Error ? error.name : "unknown",
      );
    } finally {
      running = false;
    }
  };
  const first = setTimeout(() => void check(), FIRST_CHECK_MS);
  const every = setInterval(() => void check(), EVERY_MS);
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
