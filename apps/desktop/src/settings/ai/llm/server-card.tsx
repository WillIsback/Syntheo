import { useLingui } from "@lingui/react/macro";

import { cn } from "@syntheo/utils";

import { useConnectionHealth } from "./health";
import { PROVIDER_ID, useLlmServer } from "./use-llm-server";

import {
  normalizeReasoningEffort,
  type ReasoningEffort,
} from "~/ai/reasoning-effort";
import { PersistAiSelection } from "~/settings/ai/shared/persist-selection";
import { ServerSummaryCard } from "~/settings/ai/shared/server-summary";
import { useSetSettingValue } from "~/settings/queries";
import { useConfigValues } from "~/shared/config";

// Carte « Mon serveur » de la synthèse : résumé, « Modifier », choix d'office
// du modèle. Le formulaire technique est dans « Avancé » (advanced.tsx).
export function LlmServerCard() {
  const { t } = useLingui();
  const {
    state,
    model,
    defaultModel,
    modelManaged,
    persistDefault,
    connectedLabel,
  } = useLlmServer();
  const health = useConnectionHealth();

  return (
    <ServerSummaryCard kind="llm" model={model} connectedLabel={connectedLabel}>
      {persistDefault ? (
        <PersistAiSelection
          key={`llm:${defaultModel}`}
          type="llm"
          provider={PROVIDER_ID}
          // Un modèle imposé par l'administration n'est jamais écrit.
          model={modelManaged ? undefined : defaultModel}
        />
      ) : null}
      {model && state.status === "connected" && health.status === "error" ? (
        <p role="alert" className="text-alert-foreground text-[13px]">
          {t`The selected model did not answer: ${health.message ?? ""}`}
        </p>
      ) : null}
    </ServerSummaryCard>
  );
}

const EFFORTS: ReasoningEffort[] = ["default", "low", "medium", "high"];

export function ReasoningEffortRow() {
  const { t } = useLingui();
  const { current_llm_reasoning_effort } = useConfigValues([
    "current_llm_reasoning_effort",
  ] as const);
  const setReasoningEffort = useSetSettingValue("current_llm_reasoning_effort");
  const effort = normalizeReasoningEffort(current_llm_reasoning_effort);
  const labels: Record<ReasoningEffort, string> = {
    default: t`Auto`,
    low: t`Low`,
    medium: t`Medium`,
    high: t`High`,
  };

  return (
    <div
      role="group"
      aria-label={t`Reasoning effort`}
      className="border-input inline-flex shrink-0 overflow-hidden rounded-lg border"
    >
      {EFFORTS.map((value, index) => (
        <button
          key={value}
          type="button"
          aria-pressed={effort === value}
          onClick={() => setReasoningEffort(value)}
          className={cn([
            "focus-visible:ring-ring px-3 py-1.5 text-[13px] focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset",
            index > 0 && "border-input border-l",
            effort === value
              ? "bg-primary text-primary-foreground font-semibold"
              : "bg-card hover:bg-muted",
          ])}
        >
          {labels[value]}
        </button>
      ))}
    </div>
  );
}
