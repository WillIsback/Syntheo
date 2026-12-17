import { useQuery } from "@tanstack/react-query";

import { providerCredentialIdentity } from "@syntheo/provider-validation";

import {
  probeServer,
  type ServerProbeResult,
  type ServerProtocol,
} from "./connection-test";
import type { ListedModel } from "./model-capabilities";

import { useIntelligenceDisabled } from "~/settings/managed";
import { useAiProvidersState } from "~/settings/providers";
import { useSettingsReady } from "~/settings/queries";
import { useConfigValue } from "~/shared/config";

export type ServerKind = "stt" | "llm";

export type ServerFailure = Extract<ServerProbeResult, { ok: false }>;

// États d'une carte serveur, partagés par la page et le menu des paramètres.
export type ServerConnectionState =
  | { status: "unconfigured" }
  | { status: "untested" }
  | { status: "testing" }
  | {
      status: "connected";
      latencyMs: number;
      protocol: ServerProtocol | null;
      models: string[];
      entries: ListedModel[];
      speakerDiarization?: boolean;
    }
  | { status: "failed"; failure: ServerFailure };

const SERVER_CONNECTION_QUERY_KEY = "server-connection";

// Le serveur de synthèse n'a qu'un protocole (OpenAI-compatible, `custom`) ;
// la transcription choisit entre ceux d'owhisper-client.
export const STT_SERVER_PROTOCOLS = ["openai", "nvidia"] as const;

export function resolveServerProviderId(
  kind: ServerKind,
  currentSttProvider: string | undefined,
  configured: Record<string, { base_url?: string } | undefined>,
): string {
  if (kind === "llm") return "custom";
  if (currentSttProvider) return currentSttProvider;
  // Sans choix enregistré, la carte montre le premier serveur déjà saisi.
  return (
    STT_SERVER_PROTOCOLS.find((id) =>
      String(configured[`stt:${id}`]?.base_url ?? "").trim(),
    ) ?? "openai"
  );
}

export function useServerConnection(kind: ServerKind) {
  const settingsReady = useSettingsReady();
  const intelligence = useIntelligenceDisabled();
  // LLM désactivé par réglage géré (intelligence_disabled) : aucune requête
  // vers le serveur LLM, pas même la sonde de la page Synthèse ou du point
  // d'état du menu. Tant que les réglages ne sont pas lus, rien ne part non
  // plus, sinon la sonde précéderait la lecture du réglage (issue 707).
  // L'état « désactivée » affiché suit la politique en vigueur
  // (managed_app_settings) ; le blocage vaut aussi pour la copie
  // d'app_settings.
  const disabled = kind === "llm" && intelligence.managed;
  const sttProvider = useConfigValue("current_stt_provider");
  const { providers, pendingProviderIds } = useAiProvidersState(kind);
  const providerId = resolveServerProviderId(kind, sttProvider, providers);
  const config = providers[`${kind}:${providerId}`];
  // Clé enregistrée pas encore lue au coffre : la sonde attend, sinon elle
  // partirait sans clé vers le serveur (issue 904).
  const keyPending = pendingProviderIds.has(`${kind}:${providerId}`);
  const blocked =
    keyPending || (kind === "llm" && (!settingsReady || intelligence.blocked));
  const baseUrl = String(config?.base_url ?? "").trim();
  const apiKey = String(config?.api_key ?? "").trim();

  const query = useQuery({
    queryKey: [
      SERVER_CONNECTION_QUERY_KEY,
      kind,
      providerId,
      baseUrl,
      providerCredentialIdentity({ provider: providerId, baseUrl, apiKey }),
    ],
    queryFn: ({ signal }) =>
      probeServer({ type: kind, baseUrl, apiKey }, { signal }),
    enabled: baseUrl.length > 0 && !blocked,
    retry: false,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  return {
    providerId,
    baseUrl,
    apiKey,
    disabled,
    // La sonde partira dès la clé lue : la carte la montre déjà en cours.
    state:
      keyPending && baseUrl
        ? ({ status: "testing" } as const)
        : toConnectionState(baseUrl, query),
    // Heure de la dernière sonde réussie ou non (0 avant la première).
    checkedAt: query.dataUpdatedAt,
    // Dernière réponse de la sonde, gardée pendant une nouvelle sonde, et
    // sonde terminée au moins une fois (réponse ou erreur) : la synthèse
    // d'un serveur sans clé s'en sert (issue 939).
    lastProbe: query.data,
    probeSettled: query.data !== undefined || query.isError,
    // refetch ignore `enabled` : sans cette garde, « Tester » sonderait un
    // serveur LLM bloqué.
    test: () => {
      if (!blocked) void query.refetch();
    },
  };
}

export function toConnectionState(
  baseUrl: string,
  query: { isFetching: boolean; data?: ServerProbeResult },
): ServerConnectionState {
  if (!baseUrl) return { status: "unconfigured" };
  if (query.isFetching) return { status: "testing" };
  if (!query.data) return { status: "untested" };
  if (query.data.ok) {
    return {
      status: "connected",
      latencyMs: query.data.latencyMs,
      protocol: query.data.protocol,
      models: query.data.models,
      entries: query.data.entries,
      ...(query.data.speakerDiarization === undefined
        ? {}
        : { speakerDiarization: query.data.speakerDiarization }),
    };
  }
  return { status: "failed", failure: query.data };
}
