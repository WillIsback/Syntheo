import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { extractReasoningMiddleware, wrapLanguageModel } from "ai";
import { useMemo } from "react";

import type { AIProviderStorage } from "@syntheo/store";

import { providerFetch } from "../provider-fetch";
import {
  normalizeReasoningEffort,
  type ReasoningEffort,
  reasoningEffortConnection,
  reasoningEffortMiddleware,
} from "../reasoning-effort";

import { type ProviderId, PROVIDERS } from "~/settings/ai/llm/shared";
import {
  getProviderSelectionBlockers,
  type ProviderEligibilityContext,
} from "~/settings/ai/shared/eligibility";
import { useServerConnection } from "~/settings/ai/shared/server-connection";
import { useIsManagedSetting } from "~/settings/managed";
import { useAiProvider } from "~/settings/providers";
import { useSettingsReady } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";

type WrappableLanguageModel = Parameters<typeof wrapLanguageModel>[0]["model"];

type LLMConnectionInfo = {
  providerId: ProviderId;
  modelId: string;
  baseUrl: string;
  apiKey: string;
  reasoningEffort: ReasoningEffort;
};

export type LLMConnectionStatus =
  | { status: "pending"; reason: "managed_disabled" | "settings_loading" }
  | { status: "pending"; reason: "missing_provider" }
  | { status: "pending"; reason: "missing_model"; providerId: ProviderId }
  | { status: "error"; reason: "provider_not_found"; providerId: string }
  | {
      status: "error";
      reason: "missing_config";
      providerId: ProviderId;
      missing: Array<"base_url" | "api_key">;
    }
  | { status: "success"; providerId: ProviderId; isHosted: boolean };

type LLMConnectionResult = {
  conn: LLMConnectionInfo | null;
  status: LLMConnectionStatus;
};

export const useLanguageModel = (): WrappableLanguageModel | null => {
  const { conn } = useLLMConnection();

  return useMemo(() => {
    if (!conn) return null;
    return createLanguageModel(conn);
  }, [conn]);
};

export const useLLMConnection = (): LLMConnectionResult => {
  const settingsReady = useSettingsReady();

  const {
    intelligence_disabled,
    current_llm_provider,
    current_llm_model,
    current_llm_reasoning_effort,
  } = useConfigValues([
    "intelligence_disabled",
    "current_llm_provider",
    "current_llm_model",
    "current_llm_reasoning_effort",
  ] as const);
  const { provider, keyPending } = useAiProvider("llm", current_llm_provider);
  const providerConfig = provider as AIProviderStorage | undefined;
  // Bloqué si la politique en vigueur (managed_app_settings) ou sa copie
  // d'app_settings coupe la synthèse (issue 707).
  const managedDisabled = useIsManagedSetting("intelligence_disabled");
  const disabled = managedDisabled || !!intelligence_disabled;
  // Sonde de connexion de la carte Synthèse (GET /v1/models), la même que
  // « Tester la connexion » : seule requête qui part sans clé (issue 939).
  // Réponse réduite à des valeurs simples : une nouvelle sonde au même
  // résultat ne reconstruit pas le modèle.
  const {
    baseUrl: probedUrl,
    lastProbe,
    probeSettled,
  } = useServerConnection("llm");
  const probeRefused =
    lastProbe?.ok === false && lastProbe.reason === "unauthorized";

  return useMemo<LLMConnectionResult>(
    () =>
      // Clé du serveur pas encore lue au coffre : aucun modèle, sinon la
      // vérification et le chat partiraient sans clé (issue 904).
      !settingsReady || disabled || keyPending
        ? {
            conn: null,
            status: {
              status: "pending",
              reason: disabled ? "managed_disabled" : "settings_loading",
            },
          }
        : gateKeylessServer(
            resolveLLMConnection({
              providerId: current_llm_provider,
              modelId: current_llm_model,
              reasoningEffort: normalizeReasoningEffort(
                current_llm_reasoning_effort,
              ),
              providerConfig,
            }),
            {
              baseUrl: probedUrl,
              refused: probeRefused,
              settled: probeSettled,
            },
          ),
    [
      settingsReady,
      disabled,
      keyPending,
      probedUrl,
      probeRefused,
      probeSettled,
      current_llm_model,
      current_llm_provider,
      current_llm_reasoning_effort,
      providerConfig,
    ],
  );
};

export const useLLMConnectionStatus = (): LLMConnectionStatus => {
  const { status } = useLLMConnection();
  return status;
};

// Serveur sans clé enregistrée (issue 939) : par exemple imposé par la
// politique avant le dépôt de la clé. Rien ne dit sans l'interroger s'il en
// exige une ; un serveur interne peut s'en passer. La sonde de connexion
// part donc seule, sans clé. Tant qu'elle n'a pas répondu, aucun modèle :
// la synthèse, le chat et leur vérification attendent. Si le serveur la
// refuse (401/403), la clé manque, comme un champ requis vide. Une autre
// réponse (200, serveur injoignable…) laisse le modèle tel quel. La dernière
// réponse reste valable pendant une nouvelle sonde.
export const gateKeylessServer = (
  result: LLMConnectionResult,
  probe: { baseUrl: string; refused: boolean; settled: boolean },
): LLMConnectionResult => {
  const { conn } = result;
  if (!conn || conn.apiKey || conn.baseUrl !== probe.baseUrl) return result;
  if (probe.refused) {
    return {
      conn: null,
      status: {
        status: "error",
        reason: "missing_config",
        providerId: conn.providerId,
        missing: ["api_key"],
      },
    };
  }
  if (!probe.settled) {
    return {
      conn: null,
      status: { status: "pending", reason: "settings_loading" },
    };
  }
  return result;
};

const resolveLLMConnection = (params: {
  providerId: string | undefined;
  modelId: string | undefined;
  reasoningEffort: ReasoningEffort;
  providerConfig: AIProviderStorage | undefined;
}): LLMConnectionResult => {
  const {
    providerId: rawProviderId,
    modelId,
    reasoningEffort,
    providerConfig,
  } = params;

  if (!rawProviderId) {
    return {
      conn: null,
      status: { status: "pending", reason: "missing_provider" },
    };
  }

  const providerId = rawProviderId as ProviderId;

  if (!modelId) {
    return {
      conn: null,
      status: { status: "pending", reason: "missing_model", providerId },
    };
  }

  const providerDefinition = PROVIDERS.find((p) => p.id === providerId);

  if (!providerDefinition) {
    return {
      conn: null,
      status: {
        status: "error",
        reason: "provider_not_found",
        providerId: rawProviderId,
      },
    };
  }

  const baseUrl =
    providerConfig?.base_url?.trim() ||
    providerDefinition.baseUrl?.trim() ||
    "";
  const apiKey = providerConfig?.api_key?.trim() || "";

  const context: ProviderEligibilityContext = {
    isAuthenticated: false,
    config: { base_url: baseUrl, api_key: apiKey },
  };

  const blockers = getProviderSelectionBlockers(
    providerDefinition.requirements,
    context,
  );

  if (blockers.length > 0) {
    const blocker = blockers[0];
    if (blocker.code === "missing_config") {
      return {
        conn: null,
        status: {
          status: "error",
          reason: "missing_config",
          providerId,
          missing: blocker.fields,
        },
      };
    }
  }

  return {
    conn: { providerId, modelId, baseUrl, apiKey, reasoningEffort },
    status: { status: "success", providerId, isHosted: false },
  };
};

const wrapWithThinkingMiddleware = (
  model: WrappableLanguageModel,
): WrappableLanguageModel => {
  return wrapLanguageModel({
    model,
    middleware: [
      extractReasoningMiddleware({ tagName: "think" }),
      extractReasoningMiddleware({ tagName: "thinking" }),
    ],
  });
};

const createLanguageModel = (
  conn: LLMConnectionInfo,
): WrappableLanguageModel => {
  const model = createProviderModel(conn);
  if (conn.reasoningEffort === "default") {
    return model;
  }

  // Issue 866 : un niveau refusé en 400 est retiré et la requête relancée.
  return wrapLanguageModel({
    model,
    middleware: reasoningEffortMiddleware(
      conn.providerId,
      reasoningEffortConnection(conn.baseUrl, conn.modelId),
      conn.reasoningEffort,
    ),
  });
};

const createProviderModel = (
  conn: LLMConnectionInfo,
): WrappableLanguageModel => {
  const config: Parameters<typeof createOpenAICompatible>[0] = {
    fetch: providerFetch,
    name: conn.providerId,
    baseURL: conn.baseUrl,
    // Issue 530 : vLLM, Ollama, llama.cpp server, LM Studio et TGI acceptent
    // `response_format: json_schema` et contraignent la réponse au schéma.
    // Sans cette option, seul `json_object` part et le schéma est ignoré. Un
    // serveur qui le refuse passe par la nouvelle tentative en JSON demandé
    // par consigne (ai/structured-output.ts).
    supportsStructuredOutputs: true,
  };
  if (conn.apiKey) {
    config.apiKey = conn.apiKey;
  }
  const provider = createOpenAICompatible(config);
  return wrapWithThinkingMiddleware(provider.chatModel(conn.modelId));
};
