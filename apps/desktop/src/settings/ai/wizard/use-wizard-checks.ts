import { useEffect, useRef, useState } from "react";

import type { WizardKind } from "./open";
import { type VerifyOutcome, verifyServer, verifyWritingModel } from "./verify";

// Lance la vérification de l'écran 3 et l'annule à la fermeture (ou quand
// une nouvelle vérification la remplace) : rien n'est écrit par la
// vérification. Le résultat est rattaché à la demande qui l'a produit : un
// résultat d'une demande précédente n'est jamais affiché.

export function useWizardChecks(
  input: {
    kind: WizardKind;
    baseUrl: string;
    apiKey: string;
    savedModel?: string;
    imposedModel?: string;
  } | null,
): {
  outcome: VerifyOutcome | null;
  /** Modèle recommandé par la première vérification, gardé après un autre choix. */
  recommended: string | null;
  running: boolean;
  retry: () => void;
  tryModel: (model: string) => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    outcome: VerifyOutcome;
    recommended: string | null;
  } | null>(null);
  // Essai d'un autre modèle en cours, rattaché à sa demande : une demande
  // remplacée (« Réessayer », autre entrée) ne le laisse jamais en suspens.
  const [trying, setTrying] = useState<{ key: string; model: string } | null>(
    null,
  );
  const trial = useRef<AbortController | null>(null);

  const kind = input?.kind;
  const baseUrl = input?.baseUrl;
  const apiKey = input?.apiKey;
  const savedModel = input?.savedModel;
  const imposedModel = input?.imposedModel;
  const key = input
    ? JSON.stringify([kind, baseUrl, apiKey, savedModel, imposedModel, attempt])
    : null;

  useEffect(() => {
    if (!key || !kind || baseUrl === undefined || apiKey === undefined) {
      return;
    }
    const controller = new AbortController();
    void verifyServer(
      { kind, baseUrl, apiKey, savedModel, imposedModel },
      undefined,
      controller.signal,
    ).then((outcome) => {
      if (controller.signal.aborted) return;
      setResult({
        key,
        outcome,
        recommended: outcome.status === "llm_ready" ? outcome.model : null,
      });
    });
    return () => {
      controller.abort();
      trial.current?.abort();
    };
  }, [key, kind, baseUrl, apiKey, savedModel, imposedModel]);

  const current = result && result.key === key ? result : null;
  const outcome = current?.outcome ?? null;
  const pending = trying !== null && trying.key === key;

  const tryModel = (model: string) => {
    if (
      !key ||
      !baseUrl ||
      apiKey === undefined ||
      !outcome ||
      (outcome.status !== "llm_ready" && outcome.status !== "llm_write_failed")
    ) {
      return;
    }
    trial.current?.abort();
    const controller = new AbortController();
    trial.current = controller;
    setTrying({ key, model });
    const recommended = current?.recommended ?? null;
    void verifyWritingModel(
      {
        baseUrl,
        apiKey,
        model,
        usable: outcome.usable,
        excluded: outcome.excluded,
      },
      undefined,
      controller.signal,
    ).then((next) => {
      if (controller.signal.aborted) return;
      setResult({ key, outcome: next, recommended });
      setTrying(null);
    });
  };

  return {
    outcome,
    recommended: current?.recommended ?? null,
    running: !!key && (outcome === null || pending),
    retry: () => setAttempt((value) => value + 1),
    tryModel,
  };
}
