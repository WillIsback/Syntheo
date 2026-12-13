import { t } from "@lingui/core/macro";

import { openServerWizard } from "~/settings/ai/wizard/open";

// Serveur de transcription sans clé que la sonde voit refuser (issue 943) :
// écoute, import et dictée sont refusés avant tout envoi, avec le même
// message et la même action que l'accueil : « Saisir la clé ».

export const getTranscriptionKeyMissingMessage = () =>
  t`The transcription server needs a key. Enter it to transcribe.`;

export const getEnterKeyLabel = () => t`Enter the key`;

export function enterTranscriptionKey(): void {
  openServerWizard("stt", { step: "key" });
}
