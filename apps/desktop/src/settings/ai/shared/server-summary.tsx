import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { isCleartextRemoteUrl } from "@syntheo/provider-validation";

import { CleartextNotice } from "./cleartext-warning";
import { PasteKeyOffer } from "./paste-key-offer";
import {
  ServerCard,
  ServerFailureBanner,
  ServerStatusChip,
} from "./server-card";
import { useServerConnection } from "./server-connection";

import { openServerWizard } from "~/settings/ai/wizard/open";
import {
  useIntelligenceDisabled,
  useManagedSettingIds,
} from "~/settings/managed";

// Carte « Mon serveur » (0.9.0) : une ligne de résumé et « Modifier », qui
// rouvre l'assistant prérempli. Sans serveur, un bouton ouvre l'assistant.

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px]";
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-[13px] font-medium";

function hostOf(baseUrl: string) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}

export function ServerSummaryCard({
  kind,
  model,
  connectedLabel,
  children,
}: {
  kind: "stt" | "llm";
  model?: string;
  /** Libellé de la pastille une fois connecté (nombre de modèles…). */
  connectedLabel?: string;
  children?: ReactNode;
}) {
  const { t } = useLingui();
  const { baseUrl, apiKey, providerId, state } = useServerConnection(kind);
  const managed = useManagedSettingIds();
  const allManaged = [
    `ai_provider:${kind}:${providerId}`,
    `current_${kind}_provider`,
    `current_${kind}_model`,
  ].every((id) => managed.has(id));
  const host = hostOf(baseUrl);
  // Serveur sans clé qui refuse la sonde (issue 939) : la clé manque. Un
  // bouton y mène, même quand tout le reste est imposé.
  const refused =
    state.status === "failed" && state.failure.reason === "unauthorized";
  const keyMissing = refused && !apiKey;
  // Sous politique, « Modifier » n'existe pas (issue 945) : une clé refusée
  // se change aussi par « Saisir la clé ».
  const keyButton = keyMissing || (refused && allManaged);
  // Le rappel ne vaut que pour une adresse qui sert : pas pour une synthèse
  // coupée.
  const blocked = useIntelligenceDisabled().blocked && kind === "llm";

  let summary: ReactNode = null;
  if (!baseUrl) {
    summary =
      kind === "stt" ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px]">
            <Trans>
              Did your IT department or a provider give you a server address?
            </Trans>
          </p>
          <div>
            <button
              type="button"
              className={PRIMARY}
              onClick={() => openServerWizard("stt")}
            >
              <Trans>Set up a server</Trans>
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button
            type="button"
            className={PRIMARY}
            onClick={() => openServerWizard("llm")}
          >
            <Trans>Set up</Trans>
          </button>
        </div>
      );
  } else {
    const line =
      kind === "stt"
        ? apiKey
          ? t`Transcription by ${host}, key saved.`
          : t`Transcription by ${host} (no key).`
        : model
          ? t`Summary by ${host}, model ${model}.`
          : null;
    summary = (
      <div className="flex flex-wrap items-center justify-between gap-2">
        {line ? <p className="text-[13px]">{line}</p> : <span />}
        <div className="flex flex-wrap items-center gap-2">
          {keyButton ? (
            <button
              type="button"
              className={PRIMARY}
              onClick={() => openServerWizard(kind, { step: "key" })}
            >
              <Trans>Enter the key</Trans>
            </button>
          ) : null}
          {allManaged ? (
            <p
              data-testid={`${kind}-server-managed`}
              className="text-muted-foreground text-[13px]"
            >
              <Trans>Set by your administrator.</Trans>
            </p>
          ) : (
            <button
              type="button"
              className={BUTTON}
              onClick={() => openServerWizard(kind)}
            >
              <Trans>Edit</Trans>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <ServerCard
      title={<Trans>My server</Trans>}
      status={
        <ServerStatusChip
          state={state}
          connectedLabel={connectedLabel}
          hasKey={!!apiKey}
        />
      }
    >
      {summary}
      {baseUrl && !blocked && isCleartextRemoteUrl(baseUrl) ? (
        <CleartextNotice />
      ) : null}
      {state.status === "failed" ? (
        <ServerFailureBanner
          kind={kind}
          failure={state.failure}
          baseUrl={baseUrl}
          keyMissing={keyMissing}
          managed={allManaged}
        />
      ) : null}
      {baseUrl && !blocked ? (
        <PasteKeyOffer
          kind={kind}
          providerId={providerId}
          baseUrl={baseUrl}
          // Issue 920 : serveur sans clé, ou clé refusée.
          eligible={
            !apiKey ||
            (state.status === "failed" &&
              state.failure.reason === "unauthorized")
          }
        />
      ) : null}
      {children}
    </ServerCard>
  );
}
