import { t } from "@lingui/core/macro";

import { toast } from "@syntheo/ui/components/ui/toast";

// La dictée (chat et dictée système) passe par le serveur, même quand
// « Sur ce poste » transcrit les réunions (0.9.0, story 12). On le dit à la
// première dictée de chaque lancement, sans réglage persistant. Sans serveur,
// la dictée est déjà refusée par ses propres messages.

type Input = { onDeviceChosen: boolean; serverConfigured: boolean };

let shown = false;

export function shouldWarnDictationUsesServer(input: Input): boolean {
  return input.onDeviceChosen && input.serverConfigured;
}

export const getDictationUsesServerMessage = () =>
  t`Transcription on this computer is on, but dictation still goes through your server.`;

export function notifyDictationUsesServerOnce(input: Input): void {
  if (shown || !shouldWarnDictationUsesServer(input)) return;
  shown = true;
  toast.info(getDictationUsesServerMessage(), {
    id: "dictation-uses-server",
    duration: 8000,
  });
}

export function resetDictationServerNoticeForTests(): void {
  shown = false;
}
