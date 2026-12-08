import { useQuery } from "@tanstack/react-query";

import { providerCredentialIdentity } from "@syntheo/provider-validation";

import { connectedModelsLabel } from "./labels";
import { chooseWritingModel } from "./selection";

import {
  isNonStreamingModel,
  removeNonStreamingModels,
} from "~/settings/ai/shared/list-common";
import { listCustomModels } from "~/settings/ai/shared/list-openai";
import { classifyModels } from "~/settings/ai/shared/model-capabilities";
import { useServerConnection } from "~/settings/ai/shared/server-connection";
import { useIsManagedSetting } from "~/settings/managed";
import { setSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";

export const PROVIDER_ID = "custom";

// État du serveur de synthèse, partagé par la carte « Mon serveur » (résumé,
// choix d'office) et par « Avancé » (formulaire, liste brute des modèles).
export function useLlmServer() {
  const connection = useServerConnection("llm");
  const { state, baseUrl, apiKey } = connection;
  const { current_llm_provider, current_llm_model } = useConfigValues([
    "current_llm_provider",
    "current_llm_model",
  ] as const);
  const model =
    current_llm_provider === PROVIDER_ID ? (current_llm_model ?? "") : "";

  // Même filtrage qu'avant (modèles de discussion en streaming), sur la
  // liste que le serveur publie en `/v1/models`.
  const listed = useQuery({
    queryKey: [
      "llm-server-models",
      baseUrl,
      providerCredentialIdentity({ provider: PROVIDER_ID, baseUrl, apiKey }),
    ],
    queryFn: async () =>
      removeNonStreamingModels(await listCustomModels(baseUrl, apiKey)),
    enabled: state.status === "connected" && !connection.disabled,
    retry: false,
    staleTime: 60_000,
  });
  // Issue 885 : le choix d'office ne part que de la liste chargée, avec ce
  // que le serveur dit de chaque modèle. Tant qu'elle charge, rien n'est
  // enregistré : le premier modèle annoncé peut être celui de transcription.
  // Une liste vide après une connexion réussie veut dire qu'elle a échoué
  // (délai, forme de réponse refusée) : la carte reprend alors les entrées
  // de la sonde, classées de la même façon, jamais la liste brute.
  const listedEntries = listed.data?.entries ?? [];
  const entries =
    listed.data && listedEntries.length === 0 && state.status === "connected"
      ? state.entries.filter(({ id }) => !isNonStreamingModel(id))
      : listedEntries;
  const classified = classifyModels(entries, "llm");
  const choice =
    baseUrl && listed.data
      ? chooseWritingModel(model || undefined, classified)
      : { model: "", replaceSaved: false };
  const defaultModel = choice.model;
  const modelManaged = useIsManagedSetting("current_llm_model");
  const persistDefault =
    !!defaultModel &&
    (current_llm_provider !== PROVIDER_ID || !model || choice.replaceSaved);
  // Liste de choix : toutes les entrées, dans l'ordre du serveur.
  const models = listed.data
    ? entries.map((entry) => entry.id)
    : state.status === "connected"
      ? state.models
      : [];

  const connectedLabel =
    state.status === "connected" && classified.usable.length > 0
      ? connectedModelsLabel(classified.usable.length)
      : undefined;

  const chooseModel = (next: string) => {
    // L'effort dépend du modèle : un niveau resté d'un autre modèle pourrait
    // être refusé par le nouveau.
    void setSettingValues({
      current_llm_provider: PROVIDER_ID,
      current_llm_model: next,
      current_llm_reasoning_effort: "default",
    }).catch((error) => {
      console.error("[settings] failed to update LLM selection", error);
    });
  };

  return {
    connection,
    state,
    baseUrl,
    apiKey,
    current_llm_provider,
    model,
    defaultModel,
    modelManaged,
    persistDefault,
    models,
    connectedLabel,
    chooseModel,
  };
}
