import { useSttServer } from "./use-stt-server";

import { PersistAiSelection } from "~/settings/ai/shared/persist-selection";
import { ServerSummaryCard } from "~/settings/ai/shared/server-summary";

// Carte « Mon serveur » de la transcription : résumé et « Modifier ». Le
// formulaire technique est dans « Avancé » (advanced.tsx).
export function SttServerCard() {
  const {
    anyManaged,
    managedParts,
    managedMention,
    persistDefault,
    providerId,
    persistedModel,
    providerToPersist,
    modelToPersist,
  } = useSttServer();

  return (
    <ServerSummaryCard kind="stt">
      {/* Tout imposé : le résumé le dit déjà ; sinon ce qui est imposé est
          dit en tête de carte (issue 719). */}
      {anyManaged && managedParts.length < 3 ? (
        <p
          data-testid="stt-server-managed"
          className="text-muted-foreground -mt-1.5 text-[13px]"
        >
          {managedMention}
        </p>
      ) : null}
      {persistDefault ? (
        <PersistAiSelection
          key={`stt:${providerId}:${persistedModel}:${String(providerToPersist)}:${String(modelToPersist)}`}
          type="stt"
          provider={providerToPersist ? providerId : undefined}
          model={modelToPersist ? persistedModel : undefined}
        />
      ) : null}
    </ServerSummaryCard>
  );
}
