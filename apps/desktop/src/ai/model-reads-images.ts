import {
  decideImageInput,
  imageInputKey,
  parseImageInputSettings,
} from "~/settings/ai/shared/image-input";
import { getStoredAiProvider } from "~/settings/providers";
import { getStoredSettingValues } from "~/settings/queries";
import type { SettingValues } from "~/settings/schema";

function getOptionalSettingsValue(
  settingsValues: SettingValues,
  valueId: "current_llm_provider" | "current_llm_model" | "llm_image_input",
): string | undefined {
  const value = settingsValues[valueId];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Le modèle de synthèse reçoit-il les images (issue 754) ? Le réglage
 * « Le modèle lit les images » du serveur et du modèle choisis : Oui, Non, ou
 * Automatique (résultat de la détection gardé, sinon le nom du modèle).
 */
export async function modelReadsImages(
  settingsValues: SettingValues,
): Promise<boolean> {
  const provider = getOptionalSettingsValue(
    settingsValues,
    "current_llm_provider",
  );
  const model = getOptionalSettingsValue(settingsValues, "current_llm_model");
  if (!provider || !model) return false;
  const baseUrl = String(
    (await getStoredAiProvider("llm", provider).catch(() => undefined))
      ?.base_url ?? "",
  );
  const entry = parseImageInputSettings(
    getOptionalSettingsValue(settingsValues, "llm_image_input"),
  )[imageInputKey(baseUrl, model)];
  return decideImageInput(entry, model).reads;
}

export type CurrentModelReadsImages =
  | { status: "ok"; reads: boolean }
  | { status: "error"; error: unknown };

/**
 * Même décision, sur les réglages enregistrés, pour un appelant qui ne les a
 * pas déjà lus (outil du chat, issue 806). Une lecture des réglages
 * impossible (verrou SQLite…) est rendue comme telle, sans exception, pour
 * que l'appelant la distingue d'un « non ».
 * La décision porte sur le modèle configuré (current_llm_provider,
 * current_llm_model), pas sur un éventuel `modelOverride` du transport du
 * chat : aucun appelant n'en passe aujourd'hui.
 */
export async function currentModelReadsImages(): Promise<CurrentModelReadsImages> {
  let values: SettingValues;
  try {
    ({ values } = await getStoredSettingValues());
  } catch (error) {
    return { status: "error", error };
  }
  return { status: "ok", reads: await modelReadsImages(values) };
}
