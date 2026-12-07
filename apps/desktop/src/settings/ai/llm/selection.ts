import { sortModelsByRecency } from "~/settings/ai/shared/list-common";
import {
  type ExcludedModel,
  isDeclaredNotWriting,
} from "~/settings/ai/shared/model-capabilities";

type PreferredProviderModelOptions = {
  allowSavedModelWithoutChoices?: boolean;
};

export function getPreferredProviderModel(
  savedModel: string | undefined,
  models: string[],
  options?: PreferredProviderModelOptions,
) {
  if (savedModel && models.includes(savedModel)) {
    return savedModel;
  }

  if (models.length > 0) {
    return models[0];
  }

  if (options?.allowSavedModelWithoutChoices) {
    return savedModel ?? "";
  }

  return "";
}

// Une sélection enregistrée avec un provider LLM retiré est vidée : les
// réglages redemandent un serveur OpenAI-compatible on-premise.
export function normalizeStoredLlmSelection(
  provider: string | undefined,
  model: string | undefined,
) {
  // Chaîne vide et non undefined : value_json est TEXT NOT NULL en base.
  if (provider && provider !== "custom") return { provider: "", model: "" };
  return { provider, model };
}

// Modèle de synthèse retenu d'office (spec 5.3 et 5.7). Un modèle enregistré
// est gardé, même absent de la liste ou écarté par son seul nom (un nom forcé
// dans « Avancé » gagne), sauf si le serveur déclare qu'il ne rédige pas :
// il est alors remplacé par le premier modèle qui rédige.
export function chooseWritingModel(
  savedModel: string | undefined,
  classified: { usable: string[]; excluded: ExcludedModel[] },
): { model: string; replaceSaved: boolean } {
  const declaredNotWriting =
    !!savedModel &&
    classified.excluded.some(
      (entry) => entry.id === savedModel && isDeclaredNotWriting(entry.reason),
    );
  if (savedModel && !declaredNotWriting) {
    return { model: savedModel, replaceSaved: false };
  }
  const first = sortModelsByRecency(classified.usable)[0] ?? "";
  return { model: first, replaceSaved: declaredNotWriting && first !== "" };
}
