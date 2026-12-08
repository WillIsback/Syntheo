import type { QueryClient } from "@tanstack/react-query";

import { isCleartextRemoteUrl } from "@syntheo/provider-validation";

import { useServerWizard } from "./open";

import { confirmCleartextUrl } from "~/settings/ai/shared/cleartext-confirmations";
import { setAiProvider } from "~/settings/providers";
import { setSettingValues } from "~/settings/queries";
import type { SettingValues } from "~/settings/schema";

// Écritures finales de l'assistant, faites seulement à « Terminer » : rien
// n'est écrit avant, et un réglage imposé par l'administration n'est jamais
// écrit (le déclencheur de managed_app_settings refuserait toute la
// transaction, issue 710).

export type WizardResult =
  | {
      kind: "stt";
      baseUrl: string;
      apiKey: string;
      protocol: "openai" | "nvidia";
      model: string;
      replaceOnDevice: boolean | null;
    }
  | { kind: "llm"; baseUrl: string; apiKey: string; model: string };

export type WizardWrites = {
  provider: {
    type: "stt" | "llm";
    id: string;
    changes: { base_url?: string; api_key: string };
  };
  settings: SettingValues;
  cleartextUrl: string | null;
};

export function planWizardWrites(
  result: WizardResult,
  managed: ReadonlySet<string>,
  current: { sttProvider?: string },
): WizardWrites {
  const free = (id: string) => !managed.has(id);
  const settings: Record<string, unknown> = {};
  let id: string;
  if (result.kind === "llm") {
    id = "custom";
    if (free("current_llm_provider")) settings.current_llm_provider = id;
    if (free("current_llm_model")) {
      settings.current_llm_model = result.model;
      // L'effort dépend du modèle : un niveau resté d'un autre modèle
      // pourrait être refusé.
      settings.current_llm_reasoning_effort = "default";
    }
  } else {
    id =
      !free("current_stt_provider") && current.sttProvider
        ? current.sttProvider
        : result.protocol;
    if (free("current_stt_provider")) settings.current_stt_provider = id;
    if (free("current_stt_model")) settings.current_stt_model = result.model;
    if (result.replaceOnDevice === true) settings.stt_on_device = false;
  }
  const changes: { base_url?: string; api_key: string } = {
    api_key: result.apiKey,
  };
  if (free(`ai_provider:${result.kind}:${id}`)) {
    changes.base_url = result.baseUrl;
  }
  return {
    provider: { type: result.kind, id, changes },
    settings: settings as SettingValues,
    cleartextUrl: isCleartextRemoteUrl(result.baseUrl) ? result.baseUrl : null,
  };
}

export async function applyWizardWrites(
  writes: WizardWrites,
  queryClient: QueryClient,
): Promise<void> {
  const { type, id, changes } = writes.provider;
  await setAiProvider(type, id, changes);
  if (Object.keys(writes.settings).length > 0) {
    await setSettingValues(writes.settings);
  }
  if (writes.cleartextUrl) await confirmCleartextUrl(writes.cleartextUrl);
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["ai-provider-api-keys", type] }),
    queryClient.invalidateQueries({ queryKey: ["default-ai-selection", type] }),
  ]);
  useServerWizard.getState().bump(type);
}
