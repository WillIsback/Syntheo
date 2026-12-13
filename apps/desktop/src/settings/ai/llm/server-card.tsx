import { useLingui } from "@lingui/react/macro";
import { useEffect, useRef } from "react";

import { cn } from "@syntheo/utils";

import { useConnectionHealth } from "./health";
import { PROVIDER_ID, useLlmServer } from "./use-llm-server";

import {
  normalizeReasoningEffort,
  type ReasoningEffort,
  useReasoningEffortRejected,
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
    anyManaged,
    allManaged,
    managedMention,
    persistDefault,
    providerToPersist,
    modelToPersist,
    connectedLabel,
    connection,
  } = useLlmServer();
  const health = useConnectionHealth();
  // Issue 908 : la sonde du serveur reste 5 min en cache. Si le modèle
  // échoue après elle (certificat retiré, serveur arrêté), « Connecté » est
  // périmé : la carte refait la sonde, qui reconnaît un certificat refusé
  // (issue 900), et ne parle du modèle qu'une fois le serveur confirmé.
  const modelFailedAt =
    model && state.status === "connected" && health.status === "error"
      ? (health.failedAt ?? 0)
      : null;
  const probeIsStale =
    modelFailedAt !== null && connection.checkedAt < modelFailedAt;
  // Une seule nouvelle sonde par échec du modèle.
  const retestedFor = useRef<number | null>(null);
  const { test } = connection;
  useEffect(() => {
    if (!probeIsStale || retestedFor.current === modelFailedAt) return;
    retestedFor.current = modelFailedAt;
    test();
  }, [probeIsStale, modelFailedAt, test]);

  return (
    <ServerSummaryCard kind="llm" model={model} connectedLabel={connectedLabel}>
      {/* Tout imposé : le résumé le dit déjà ; sinon ce qui est imposé est
          dit en tête de carte (issue 916). */}
      {anyManaged && !allManaged ? (
        <p
          data-testid="llm-server-managed"
          className="text-muted-foreground -mt-1.5 text-[13px]"
        >
          {managedMention}
        </p>
      ) : null}
      {persistDefault ? (
        <PersistAiSelection
          key={`llm:${defaultModel}:${String(providerToPersist)}:${String(modelToPersist)}`}
          type="llm"
          // Un réglage imposé par l'administration n'est jamais écrit.
          provider={providerToPersist ? PROVIDER_ID : undefined}
          model={modelToPersist ? defaultModel : undefined}
        />
      ) : null}
      {modelFailedAt !== null && !probeIsStale ? (
        <p role="alert" className="text-alert-foreground text-[13px]">
          {health.message
            ? t`The selected model did not answer: ${health.message}`
            : t`The selected model did not answer.`}
        </p>
      ) : null}
    </ServerSummaryCard>
  );
}

const EFFORTS: ReasoningEffort[] = ["default", "low", "medium", "high"];

export function ReasoningEffortRow({
  connection = null,
}: {
  /** Adresse et modèle en cours (reasoningEffortConnection), s'il y en a. */
  connection?: string | null;
}) {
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

  const levelLabel = labels[effort];
  // Issue 866 : niveau refusé par le serveur pour ce modèle, non appliqué.
  const rejected = useReasoningEffortRejected(connection, effort);

  return (
    <div className="flex flex-col items-end gap-1.5">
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
      {rejected ? (
        <p
          role="status"
          className="text-alert-foreground max-w-xs text-right text-[12px]"
        >
          {t`The server refused the ${levelLabel} level for this model: requests are sent without it. Choose Auto or another level.`}
        </p>
      ) : null}
    </div>
  );
}
