import { Trans } from "@lingui/react/macro";

import { LlmAdvanced } from "./advanced";
import { LlmNoServerCard } from "./no-server-card";
import { LlmServerCard } from "./server-card";

import { AdvancedSection } from "~/settings/ai/shared/advanced-section";
import { useServerConnection } from "~/settings/ai/shared/server-connection";
import { useIntelligenceDisabled } from "~/settings/managed";
import { SettingsPageTitle } from "~/settings/page-title";
import { useAiProvidersState } from "~/settings/providers";

// Réglages ouverts par une demande de focus vers « Avancé ».
const ADVANCED_SETTING_IDS = [
  "llm-server",
  "llm-model",
  "llm-reasoning-effort",
] as const;

export function LLM() {
  // Synthèse désactivée par réglage géré : ni carte serveur (sonde, liste des
  // modèles) ni choix du modèle, dont l'écriture serait refusée par les
  // déclencheurs de managed_app_settings sans rien afficher (issue 707). Le
  // message suit la politique en vigueur : la copie d'app_settings reste quand
  // l'administrateur retire la clé.
  const disabled = useIntelligenceDisabled().managed;
  // Sans adresse enregistrée, « Comment obtenir vos synthèses ? » remplace
  // le résumé (story 5). Rien n'est choisi avant la lecture des réglages :
  // la carte ne clignote pas au premier rendu.
  const { isReady } = useAiProvidersState("llm");
  const { baseUrl } = useServerConnection("llm");
  const title = (
    <SettingsPageTitle
      title={<Trans>Synthesis</Trans>}
      lede={
        <Trans>
          The language model that writes your meeting notes and answers when you
          ask a note a question.
        </Trans>
      }
    />
  );
  if (disabled) {
    return (
      <div className="flex flex-col gap-[26px]">
        {title}
        <p role="note" className="text-muted-foreground text-[13px]">
          <Trans>Set by your administrator.</Trans>
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-[26px]">
      {title}
      {!isReady ? null : baseUrl ? <LlmServerCard /> : <LlmNoServerCard />}
      <AdvancedSection settingIds={ADVANCED_SETTING_IDS}>
        <LlmAdvanced />
      </AdvancedSection>
    </div>
  );
}
