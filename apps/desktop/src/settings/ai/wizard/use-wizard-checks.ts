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
  } | null,
): {
  outcome: VerifyOutcome | null;
  running: boolean;
  retry: () => void;
  tryModel: (model: string) => void;
} {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string;
    outcome: VerifyOutcome;
  } | null>(null);
  const [trying, setTrying] = useState<string | null>(null);
  const trial = useRef<AbortController | null>(null);

  const kind = input?.kind;
  const baseUrl = input?.baseUrl;
  const apiKey = input?.apiKey;
  const savedModel = input?.savedModel;
  const key = input
    ? JSON.stringify([kind, baseUrl, apiKey, savedModel, attempt])
    : null;

  useEffect(() => {
    if (!key || !kind || baseUrl === undefined || apiKey === undefined) {
      return;
    }
    const controller = new AbortController();
    void verifyServer(
      { kind, baseUrl, apiKey, savedModel },
      undefined,
      controller.signal,
    ).then((outcome) => {
      if (!controller.signal.aborted) setResult({ key, outcome });
    });
    return () => {
      controller.abort();
      trial.current?.abort();
    };
  }, [key, kind, baseUrl, apiKey, savedModel]);

  const outcome = result && result.key === key ? result.outcome : null;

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
    setTrying(model);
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
      setResult({ key, outcome: next });
      setTrying(null);
    });
  };

  return {
    outcome,
    running: !!key && (outcome === null || trying !== null),
    retry: () => setAttempt((value) => value + 1),
    tryModel,
  };
}
