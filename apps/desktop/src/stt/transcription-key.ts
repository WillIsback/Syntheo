import { t } from "@lingui/core/macro";

import { openServerWizard } from "~/settings/ai/wizard/open";

// Serveur de transcription sans clé que la sonde voit refuser (issue 943) :
// écoute, import et dictée sont refusés avant tout envoi, avec le même
// message et la même action que l'accueil : « Saisir la clé ».

// Issue 956 : refus faute de clé levé par la transcription par lot. Le
// message est un code stable : la note d'un import d'agent le garde tel quel
// et le traduit à l'affichage.
const TRANSCRIPTION_KEY_MISSING = "transcription_key_missing";

export class TranscriptionKeyMissingError extends Error {
  constructor() {
    super(TRANSCRIPTION_KEY_MISSING);
    this.name = "TranscriptionKeyMissingError";
  }
}

export const isTranscriptionKeyMissingError = (error: unknown): boolean =>
  (error instanceof Error ? error.message : String(error)) ===
  TRANSCRIPTION_KEY_MISSING;

export const getTranscriptionKeyMissingMessage = () =>
  t`The transcription server needs a key. Enter it to transcribe.`;

export const getEnterKeyLabel = () => t`Enter the key`;

export function enterTranscriptionKey(): void {
  openServerWizard("stt", { step: "key" });
}
