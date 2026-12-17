import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";

import { CircleNotch } from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import {
  describeCheckFailure,
  noModel,
  notRecognizedFor,
} from "./check-messages";
import type { WizardKind } from "./open";
import { useWizardChecks } from "./use-wizard-checks";
import type { WizardResult } from "./writes";

import { useManagedSettingIds } from "~/settings/managed";
import { useConfigValue } from "~/shared/config";
import { getDefaultSttModel } from "~/stt/model-selection";
import { useOnDeviceStatus } from "~/stt/on-device";

// Écran 3 : vérification automatique (serveur, clé, modèle), choix du
// modèle de synthèse, question « Sur ce poste », puis « Terminer ».

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-3 py-1.5 text-[13px] disabled:opacity-60";
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-60";

type Mark = "pending" | "ok" | "failed";

export function CheckStep({
  kind,
  baseUrl,
  apiKey,
  noKey,
  onFixKey,
  onFixAddress,
  onFinish,
}: {
  kind: WizardKind;
  baseUrl: string;
  apiKey: string;
  noKey: boolean;
  onFixKey: () => void;
  onFixAddress: () => void;
  onFinish: (
    result: WizardResult,
    options?: { focusProtocol?: boolean },
  ) => void;
}) {
  const { t } = useLingui();
  // Un modèle de synthèse déjà enregistré qui rédige est gardé.
  const savedLlmModel = useConfigValue("current_llm_model");
  const savedModel =
    kind === "llm" && typeof savedLlmModel === "string" && savedLlmModel
      ? savedLlmModel
      : undefined;
  // Modèle imposé par l'administration (issue 916) : seul vérifié, jamais
  // remplacé par un autre choix.
  const imposedModel = useManagedSettingIds().has("current_llm_model")
    ? savedModel
    : undefined;
  const { outcome, recommended, running, retry, tryModel } = useWizardChecks({
    kind,
    baseUrl,
    apiKey,
    savedModel,
    imposedModel,
  });
  const onDevice = !!useConfigValue("stt_on_device");
  const onDeviceAllowed = useOnDeviceStatus().data?.allowed !== false;
  const [replaceOnDevice, setReplaceOnDevice] = useState<boolean | null>(null);
  const host = hostOf(baseUrl);

  const marks: [Mark, Mark, Mark] =
    !outcome || running
      ? ["pending", "pending", "pending"]
      : outcome.status === "server_failed"
        ? outcome.failure.reason === "unauthorized"
          ? ["ok", "failed", "pending"]
          : ["failed", "pending", "pending"]
        : outcome.status === "llm_write_failed" &&
            outcome.reason === "unauthorized"
          ? ["ok", "failed", "pending"]
          : outcome.status === "llm_ready" || outcome.status === "stt_ready"
            ? ["ok", "ok", "ok"]
            : ["ok", "ok", "failed"];
  const labels = [
    t`The server answers`,
    noKey ? t`Access without a key accepted` : t`The key is accepted`,
    kind === "llm"
      ? t`A model wrote a test sentence`
      : t`Live transcription available`,
  ];

  const ready =
    !running &&
    (outcome?.status === "llm_ready" || outcome?.status === "stt_ready");
  const keyRefused =
    !running &&
    ((outcome?.status === "server_failed" &&
      outcome.failure.reason === "unauthorized") ||
      (outcome?.status === "llm_write_failed" &&
        outcome.reason === "unauthorized"));
  const askOnDevice =
    kind === "stt" &&
    outcome?.status === "stt_ready" &&
    onDevice &&
    onDeviceAllowed;

  let failure: { text: string; action: string } | null = null;
  if (outcome && !running && !ready) {
    failure =
      outcome.status === "server_failed" &&
      outcome.failure.reason === "not_found"
        ? { text: notRecognizedFor(kind), action: "fix_address" }
        : describeCheckFailure(outcome, host);
    // Le modèle imposé ne se remplace pas : l'administrateur seul le change.
    if (imposedModel && failure.action === "choose_model") {
      failure = {
        text: t`The model ${imposedModel} set by your administrator did not write a sentence. Tell your administrator.`,
        action: "save_anyway",
      };
    }
  }

  // Modèles proposés : le recommandé d'abord coché ; après un échec de la
  // phrase de test, les autres modèles utilisables, sans celui qui a échoué.
  const models = imposedModel
    ? []
    : !running && outcome?.status === "llm_ready" && outcome.usable.length > 1
      ? outcome.usable
      : !running &&
          outcome?.status === "llm_write_failed" &&
          (outcome.reason === "no_text" || outcome.reason === "refused")
        ? outcome.usable.filter((id) => id !== outcome.model)
        : [];
  // Modèle coché : celui de la dernière phrase de test réussie ; le badge
  // « Recommandé » reste sur le modèle recommandé au départ.
  const checked = outcome?.status === "llm_ready" ? outcome.model : null;
  const excluded = outcome && "excluded" in outcome ? outcome.excluded : [];

  const list = excluded
    .map((entry) =>
      entry.reason === "declared_transcription"
        ? `${entry.id} ${t`(transcription)`}`
        : entry.id,
    )
    .join(", ");

  const finish = (model: string) => {
    if (kind === "llm") {
      onFinish({ kind: "llm", baseUrl, apiKey, model });
    } else if (outcome?.status === "stt_ready") {
      onFinish({
        kind: "stt",
        baseUrl,
        apiKey,
        protocol: outcome.protocol,
        model,
        replaceOnDevice: askOnDevice ? replaceOnDevice : null,
      });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">
        {running || !outcome
          ? t({ message: "Checking…", context: "server wizard" })
          : ready
            ? t`All set`
            : keyRefused
              ? t`The key is refused`
              : null}
      </h2>
      <ul className="flex flex-col gap-1.5">
        {labels.map((label, index) => (
          <li
            key={label}
            className={cn([
              "flex items-center gap-2 text-[13px]",
              marks[index] === "pending" && "text-muted-foreground",
              marks[index] === "failed" && "text-destructive",
            ])}
          >
            {marks[index] === "pending" && running ? (
              <CircleNotch className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <span aria-hidden className="inline-block size-3.5 text-center">
                {marks[index] === "ok"
                  ? "✓"
                  : marks[index] === "failed"
                    ? "✕"
                    : "·"}
              </span>
            )}
            {label}
          </li>
        ))}
      </ul>

      {failure ? (
        <div role="alert" className="flex flex-col gap-2 text-[13px]">
          <p>{failure.text}</p>
          {failure.action === "save_anyway" ? (
            <p>
              <Trans>
                You can save anyway: Syntheo will check again at the first
                summary.
              </Trans>
            </p>
          ) : null}
          {failure.action === "choose_model" &&
          models.length === 0 &&
          outcome?.status === "llm_write_failed" ? (
            <p>{noModel()}</p>
          ) : null}
        </div>
      ) : null}

      {models.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="text-[13px] font-medium" id="wizard-models">
            <Trans>Model that will write your summaries</Trans>
          </p>
          <div
            role="radiogroup"
            aria-labelledby="wizard-models"
            className="flex flex-col gap-1"
          >
            {models.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={id === checked}
                disabled={running}
                onClick={() => {
                  if (id !== checked) tryModel(id);
                }}
                className="border-border hover:bg-muted aria-checked:border-primary flex items-center justify-between rounded-md border px-3 py-1.5 text-left text-[13px]"
              >
                <span>{id}</span>
                {id === recommended ? (
                  <span className="text-muted-foreground text-[12px]">
                    <Trans>Recommended</Trans>
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {excluded.length > 0 &&
      (models.length > 0 || outcome?.status === "llm_ready") ? (
        <p className="text-muted-foreground text-[12px]">
          {t`Hidden because they cannot write: ${list}.`}
        </p>
      ) : null}

      {askOnDevice ? (
        <div className="bg-muted flex flex-col gap-2 rounded-md px-3 py-2 text-[13px]">
          <p>
            <Trans>Use this server instead of this computer?</Trans>
          </p>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={replaceOnDevice === true}
              className={BUTTON}
              onClick={() => setReplaceOnDevice(true)}
            >
              <Trans>Yes, use this server</Trans>
            </button>
            <button
              type="button"
              aria-pressed={replaceOnDevice === false}
              className={BUTTON}
              onClick={() => setReplaceOnDevice(false)}
            >
              <Trans>No, keep this computer</Trans>
            </button>
          </div>
        </div>
      ) : null}

      {ready ? (
        <p className="text-[13px]">
          {kind === "llm"
            ? t`Your next meetings will get their summary.`
            : askOnDevice && replaceOnDevice === false
              ? t`This computer keeps transcribing your meetings. The server is saved: it is used for dictation, and you can switch to it with the “Transcribe on this computer” switch.`
              : askOnDevice && replaceOnDevice === null
                ? null
                : t`Your next meetings will be transcribed by this server.`}
        </p>
      ) : null}

      <div className="flex flex-wrap justify-end gap-1.5">
        {failure?.action === "fix_key" ? (
          <button type="button" className={BUTTON} onClick={onFixKey}>
            <Trans>Fix the key</Trans>
          </button>
        ) : null}
        {failure?.action === "fix_address" ? (
          <button type="button" className={BUTTON} onClick={onFixAddress}>
            <Trans>Fix the address</Trans>
          </button>
        ) : null}
        {failure?.action === "retry" || failure?.action === "save_anyway" ? (
          <button type="button" className={BUTTON} onClick={retry}>
            <Trans>Try again</Trans>
          </button>
        ) : null}
        {failure?.action === "save_anyway" &&
        outcome?.status === "llm_write_failed" ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() => finish(outcome.model)}
          >
            <Trans>Save anyway</Trans>
          </button>
        ) : null}
        {failure?.action === "advanced" ? (
          <button
            type="button"
            className={PRIMARY}
            onClick={() =>
              onFinish(
                {
                  kind: "stt",
                  baseUrl,
                  apiKey,
                  protocol: "openai",
                  model: getDefaultSttModel("openai") ?? "",
                  replaceOnDevice: null,
                },
                { focusProtocol: true },
              )
            }
          >
            <Trans>Save and choose the protocol</Trans>
          </button>
        ) : null}
        {ready ? (
          <button
            type="button"
            className={PRIMARY}
            disabled={askOnDevice && replaceOnDevice === null}
            onClick={() =>
              finish(
                outcome?.status === "llm_ready" ||
                  outcome?.status === "stt_ready"
                  ? outcome.model
                  : "",
              )
            }
          >
            <Trans>Finish</Trans>
          </button>
        ) : null}
      </div>
    </div>
  );
}

function hostOf(baseUrl: string) {
  try {
    return new URL(baseUrl).host;
  } catch {
    return baseUrl;
  }
}
