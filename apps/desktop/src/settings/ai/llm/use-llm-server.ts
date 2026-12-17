import { useLingui } from "@lingui/react/macro";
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
import { useManagedSettingIds } from "~/settings/managed";
import { setSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";

export const PROVIDER_ID = "custom";

// État du serveur de synthèse, partagé par la carte « Mon serveur » (résumé,
// choix d'office) et par « Avancé » (formulaire, liste brute des modèles).
export function useLlmServer() {
  const { t } = useLingui();
  const connection = useServerConnection("llm");
  const { state, baseUrl, apiKey } = connection;
  const { current_llm_provider, current_llm_model } = useConfigValues([
    "current_llm_provider",
    "current_llm_model",
  ] as const);
  // Réglages imposés par l'administration (managed_settings.json, issue
  // 916), comme pour la transcription : chaque champ ne se fige que si sa
  // propre clé est gérée, et aucune écriture ne vise une clé gérée (le
  // déclencheur refuserait toute la transaction). La clé d'API reste
  // saisissable dans tous les cas.
  const managedIds = useManagedSettingIds();
  const addressManaged = managedIds.has(`ai_provider:llm:${PROVIDER_ID}`);
  const providerManaged = managedIds.has("current_llm_provider");
  const modelManaged = managedIds.has("current_llm_model");
  const anyManaged = addressManaged || providerManaged || modelManaged;
  const allManaged = addressManaged && providerManaged && modelManaged;
  // Ce qui est imposé, dit en tête de carte. Le fournisseur n'est pas
  // affiché : la synthèse n'en connaît qu'un.
  const managedParts = [
    addressManaged ? t`server address` : null,
    modelManaged ? t`model` : null,
  ].filter((part): part is string => part !== null);
  const managedMention =
    allManaged || managedParts.length === 0
      ? t`Set by your administrator.`
      : t`Set by your administrator: ${managedParts.join(", ")}.`;

  // Modèle imposé : affiché tel quel, même sans fournisseur enregistré.
  const model = modelManaged
    ? (current_llm_model ?? "")
    : current_llm_provider === PROVIDER_ID
      ? (current_llm_model ?? "")
      : "";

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
  // Choix d'office, sans les clés gérées.
  const providerToPersist =
    !providerManaged && current_llm_provider !== PROVIDER_ID;
  const modelToPersist =
    !modelManaged &&
    (current_llm_provider !== PROVIDER_ID || !model || choice.replaceSaved);
  const persistDefault =
    !!defaultModel && (providerToPersist || modelToPersist);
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
    if (modelManaged) return;
    // L'effort dépend du modèle : un niveau resté d'un autre modèle pourrait
    // être refusé par le nouveau.
    void setSettingValues({
      ...(providerManaged ? {} : { current_llm_provider: PROVIDER_ID }),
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
    addressManaged,
    providerManaged,
    modelManaged,
    anyManaged,
    allManaged,
    managedMention,
    persistDefault,
    providerToPersist,
    modelToPersist,
    models,
    connectedLabel,
    chooseModel,
  };
}
