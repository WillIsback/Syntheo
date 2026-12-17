import {
  APICallError,
  type defaultSettingsMiddleware,
  type LanguageModelMiddleware,
} from "ai";
import { useSyncExternalStore } from "react";

const REASONING_EFFORTS = ["default", "low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const normalizeReasoningEffort = (value: unknown): ReasoningEffort =>
  REASONING_EFFORTS.includes(value as ReasoningEffort)
    ? (value as ReasoningEffort)
    : "default";

// Le seul provider, OpenAI-compatible, transmet `reasoning_effort`. Un
// serveur qui ne le connaît pas l'ignore ; un serveur qui refuse le niveau
// (issue 866) passe par reasoningEffortMiddleware.
const supportsReasoningEffort = (_providerId: string): boolean => true;

type ProviderOptions = NonNullable<
  Parameters<typeof defaultSettingsMiddleware>[0]["settings"]["providerOptions"]
>;

export const reasoningProviderOptions = (
  providerId: string,
  _modelId: string,
  effort: ReasoningEffort,
): ProviderOptions | null => {
  if (effort === "default" || !supportsReasoningEffort(providerId)) {
    return null;
  }

  // @ai-sdk/openai-compatible lit les options sous le nom du provider et
  // envoie `reasoning_effort`.
  return { [providerId]: { reasoningEffort: effort } };
};

// Issue 866 : certains modèles servis par vLLM refusent un niveau en 400
// (« unsupported reasoning_effort value: 'medium' »). La requête est relancée
// une fois sans le niveau, et le refus est retenu pour la connexion (adresse
// et modèle) jusqu'au redémarrage : les requêtes suivantes partent sans lui,
// et le réglage le dit.

const rejectedEfforts = new Set<string>();
const rejectionListeners = new Set<() => void>();
let rejectionVersion = 0;

const rejectionKey = (connection: string, effort: ReasoningEffort) =>
  `${connection}\u0000${effort}`;

/** Identifiant d'une connexion pour le registre des refus. */
export const reasoningEffortConnection = (baseUrl: string, modelId: string) =>
  `${baseUrl.trim().replace(/\/+$/, "")}|${modelId}`;

export const isReasoningEffortRejected = (
  connection: string,
  effort: ReasoningEffort,
): boolean => rejectedEfforts.has(rejectionKey(connection, effort));

function markReasoningEffortRejected(
  connection: string,
  effort: ReasoningEffort,
) {
  const key = rejectionKey(connection, effort);
  if (rejectedEfforts.has(key)) return;
  rejectedEfforts.add(key);
  rejectionVersion += 1;
  for (const listener of rejectionListeners) listener();
}

/** Pour les tests. */
export function resetReasoningEffortRejections() {
  rejectedEfforts.clear();
  rejectionVersion += 1;
  for (const listener of rejectionListeners) listener();
}

function subscribeToRejections(listener: () => void) {
  rejectionListeners.add(listener);
  return () => {
    rejectionListeners.delete(listener);
  };
}

/** Le niveau choisi a-t-il été refusé par ce serveur pour ce modèle ? */
export function useReasoningEffortRejected(
  connection: string | null,
  effort: ReasoningEffort,
): boolean {
  useSyncExternalStore(
    subscribeToRejections,
    () => rejectionVersion,
    () => rejectionVersion,
  );
  return connection !== null && isReasoningEffortRejected(connection, effort);
}

/** Réponse 400 du serveur qui porte sur `reasoning_effort`. */
export function isReasoningEffortRefusal(error: unknown): boolean {
  if (!APICallError.isInstance(error) || error.statusCode !== 400) {
    return false;
  }
  const text = `${error.responseBody ?? ""} ${error.message}`;
  return /reasoning[_ ]?effort/i.test(text);
}

type CallParams = Parameters<
  NonNullable<LanguageModelMiddleware["transformParams"]>
>[0]["params"];

function withoutEffort(params: CallParams, providerId: string): CallParams {
  const options = params.providerOptions?.[providerId];
  if (!options || !("reasoningEffort" in options)) return params;
  const { reasoningEffort: _dropped, ...rest } = options;
  return {
    ...params,
    providerOptions: { ...params.providerOptions, [providerId]: rest },
  };
}

/**
 * Ajoute le niveau d'effort choisi aux requêtes et, si le serveur le refuse
 * en 400, relance une fois sans lui (génération comme flux).
 */
export function reasoningEffortMiddleware(
  providerId: string,
  connection: string,
  effort: ReasoningEffort,
): LanguageModelMiddleware {
  const options = reasoningProviderOptions(providerId, "", effort);
  return {
    specificationVersion: "v3",
    transformParams: async ({ params }) => {
      if (!options || isReasoningEffortRejected(connection, effort)) {
        return params;
      }
      return {
        ...params,
        providerOptions: {
          ...params.providerOptions,
          [providerId]: {
            ...params.providerOptions?.[providerId],
            ...options[providerId],
          },
        },
      };
    },
    wrapGenerate: async ({ doGenerate, params, model }) => {
      try {
        return await doGenerate();
      } catch (error) {
        if (!options || !isReasoningEffortRefusal(error)) throw error;
        markReasoningEffortRejected(connection, effort);
        return model.doGenerate(withoutEffort(params, providerId));
      }
    },
    wrapStream: async ({ doStream, params, model }) => {
      try {
        return await doStream();
      } catch (error) {
        if (!options || !isReasoningEffortRefusal(error)) throw error;
        markReasoningEffortRejected(connection, effort);
        return model.doStream(withoutEffort(params, providerId));
      }
    },
  };
}
