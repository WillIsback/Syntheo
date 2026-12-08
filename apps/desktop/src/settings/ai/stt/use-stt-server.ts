import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useRef } from "react";

import type { ServerProtocol } from "~/settings/ai/shared/connection-test";
import type { ModelOption } from "~/settings/ai/shared/server-card";
import {
  STT_SERVER_PROTOCOLS,
  useServerConnection,
} from "~/settings/ai/shared/server-connection";
import { useManagedSettingIds } from "~/settings/managed";
import { setAiProvider } from "~/settings/providers";
import { useSetSettingValues } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";
import { isConfiguredSttModel } from "~/stt/capabilities";
import { getDefaultSttModel } from "~/stt/model-selection";

export type Protocol = (typeof STT_SERVER_PROTOCOLS)[number];

// État du serveur de transcription, partagé par la carte « Mon serveur »
// (résumé, enregistrement du choix d'office) et par « Avancé » (formulaire,
// protocole, modèles).
export function useSttServer() {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const connection = useServerConnection("stt");
  const { state, baseUrl } = connection;
  const providerId = connection.providerId as Protocol;
  const { current_stt_provider, current_stt_model } = useConfigValues([
    "current_stt_provider",
    "current_stt_model",
  ] as const);
  const setSelection = useSetSettingValues();
  const lastModels = useRef<Record<string, string>>({});
  // Réglages imposés par l'administration (managed_settings.json). Les
  // déclencheurs de managed_app_settings refusent toute autre valeur, et
  // avec elle la transaction entière : chaque champ ne se verrouille que si
  // sa propre clé est gérée, et aucune écriture ne vise une clé gérée
  // (issue 710). La clé API reste saisissable dans tous les cas.
  const managedIds = useManagedSettingIds();
  const addressManaged = managedIds.has(`ai_provider:stt:${providerId}`);
  const providerManaged = managedIds.has("current_stt_provider");
  const modelManaged = managedIds.has("current_stt_model");
  const anyManaged = addressManaged || providerManaged || modelManaged;
  // Fournisseur et modèle à écrire, sans les clés gérées.
  const selection = (provider: string, model: string) => ({
    ...(providerManaged ? {} : { current_stt_provider: provider }),
    ...(modelManaged ? {} : { current_stt_model: model }),
  });

  // Modèle imposé : affiché tel quel, même sans adresse ni fournisseur
  // enregistré (issue 719).
  const model = modelManaged
    ? (current_stt_model ?? "")
    : current_stt_provider === providerId &&
        isConfiguredSttModel(current_stt_provider, current_stt_model)
      ? (current_stt_model ?? "")
      : "";
  // Ce qui est imposé, dit en tête de carte (issue 719) : « Réglé par votre
  // administrateur. » seul laissait croire que tout le serveur l'était.
  const managedParts = [
    addressManaged ? t`server address` : null,
    providerManaged ? t`protocol` : null,
    modelManaged ? t`model` : null,
  ].filter((part): part is string => part !== null);
  const managedMention =
    managedParts.length === 3
      ? t`Set by your administrator.`
      : t`Set by your administrator: ${managedParts.join(", ")}.`;

  const protocols: Record<Protocol, { label: string; hint: string }> = {
    openai: {
      label: t`OpenAI compatible (realtime and batch)`,
      hint: t`vLLM, speaches, faster-whisper-server`,
    },
    nvidia: { label: t`NVIDIA NeMo-Speech.cpp`, hint: t`Nemotron` },
  };

  const announced =
    state.status === "connected" && state.protocol === providerId
      ? state.models
      : [];
  // NeMo-Speech.cpp sert le seul modèle qu'il a chargé, quel que soit celui
  // que nomme le client : sans test de connexion, on propose le modèle de
  // référence.
  const nvidiaModels = announced.length
    ? announced
    : [getDefaultSttModel("nvidia") ?? ""];
  const models: ModelOption[] =
    providerId === "nvidia"
      ? nvidiaModels.map((id) => ({ id }))
      : state.status === "connected"
        ? state.models.map((id) => ({ id }))
        : [];

  // Le modèle par défaut est enregistré dès qu'une adresse existe : le
  // premier que le serveur annonce, sinon celui du protocole.
  const fallbackModel = announced[0] ?? getDefaultSttModel(providerId);
  // Un modèle enregistré que le serveur NeMo-Speech.cpp n'annonce pas (le
  // modèle de référence avant le test) cède la place au modèle servi.
  const staleNvidiaModel =
    providerId === "nvidia" &&
    !!model &&
    announced.length > 0 &&
    !announced.includes(model);
  const persistedModel = staleNvidiaModel
    ? announced[0]
    : model || fallbackModel || "";
  // Le fournisseur s'écrit avec le modèle, ou seul s'il change ; jamais une
  // clé gérée.
  const modelToPersist =
    (current_stt_provider !== providerId ||
      (!model && !!fallbackModel) ||
      staleNvidiaModel) &&
    !modelManaged;
  const providerToPersist =
    !providerManaged && (current_stt_provider !== providerId || modelToPersist);
  const persistDefault = !!baseUrl && (providerToPersist || modelToPersist);

  const chooseProtocol = (next: Protocol) => {
    if (providerManaged || next === providerId) return;
    // Revenir au protocole précédent retrouve le modèle qu'il utilisait.
    if (model) lastModels.current[providerId] = model;
    setSelection(
      selection(
        next,
        lastModels.current[next] ?? getDefaultSttModel(next) ?? "",
      ),
    );
  };

  const detected: ServerProtocol | null =
    state.status === "connected" ? state.protocol : null;
  const detectedLabel = detected ? protocols[detected].label : "";
  // Adopter le protocole détecté recopie l'adresse sur l'autre fournisseur :
  // impossible si le protocole ou l'adresse de cet autre fournisseur est
  // imposé.
  const canAdoptDetected =
    !!detected &&
    detected !== providerId &&
    !providerManaged &&
    !managedIds.has(`ai_provider:stt:${detected}`);
  const adoptDetected = async () => {
    if (!canAdoptDetected || !detected) return;
    await setAiProvider("stt", detected, {
      base_url: baseUrl,
      api_key: connection.apiKey,
    });
    await queryClient.invalidateQueries({
      queryKey: ["ai-provider-api-keys", "stt"],
    });
    chooseProtocol(detected);
  };

  return {
    connection,
    state,
    baseUrl,
    providerId,
    current_stt_provider,
    managedIds,
    addressManaged,
    providerManaged,
    modelManaged,
    anyManaged,
    managedParts,
    managedMention,
    protocols,
    model,
    models,
    persistDefault,
    persistedModel,
    providerToPersist,
    modelToPersist,
    chooseModel: (next: string) => {
      if (!modelManaged) setSelection(selection(providerId, next));
    },
    chooseProtocol,
    detected,
    detectedLabel,
    canAdoptDetected,
    adoptDetected,
  };
}
