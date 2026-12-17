import { t } from "@lingui/core/macro";

import { isLLMKeyMissing, useLLMConnectionStatus } from "~/ai/hooks";
import { openServerWizard } from "~/settings/ai/wizard/open";

// Serveur de synthèse sans clé que la sonde voit refuser (issues 939 et
// 949) : « Générer le compte rendu » dit que seule la clé manque et mène à
// « Saisir la clé », au lieu de « Set up AI summaries first. ».

export function useSummaryKeyMissing(): boolean {
  return isLLMKeyMissing(useLLMConnectionStatus());
}

export const getSummaryKeyMissingMessage = () =>
  t`The summary server needs a key. Enter it to get a summary.`;

export function enterSummaryKey(): void {
  openServerWizard("llm", { step: "key" });
}
