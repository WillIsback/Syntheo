import { chooseWritingModel } from "~/settings/ai/llm/selection";
import { probeServer } from "~/settings/ai/shared/connection-test";
import {
  classifyModels,
  type ExcludedModel,
} from "~/settings/ai/shared/model-capabilities";
import type { ServerFailure } from "~/settings/ai/shared/server-connection";
import {
  probeWritingModel,
  type WritingProbeFailure,
} from "~/settings/ai/shared/writing-probe";
import { getDefaultSttModel } from "~/stt/model-selection";

// Écran 3 de l'assistant : vérification automatique du serveur, de la clé
// et du modèle. Pour la synthèse, le modèle recommandé passe une phrase de
// test avant d'être proposé.

export type VerifyDeps = {
  probe: typeof probeServer;
  writeTest: typeof probeWritingModel;
};

export type VerifyOutcome =
  | { status: "server_failed"; failure: ServerFailure }
  | { status: "stt_ready"; protocol: "openai" | "nvidia"; model: string }
  | { status: "stt_unknown_protocol" }
  | {
      status: "llm_ready";
      model: string;
      usable: string[];
      excluded: ExcludedModel[];
    }
  | { status: "llm_no_model"; excluded: ExcludedModel[] }
  | {
      status: "llm_write_failed";
      model: string;
      reason: WritingProbeFailure;
      usable: string[];
      excluded: ExcludedModel[];
    };

const DEFAULT_DEPS: VerifyDeps = {
  probe: probeServer,
  writeTest: probeWritingModel,
};

export async function verifyServer(
  input: {
    kind: "stt" | "llm";
    baseUrl: string;
    apiKey: string;
    savedModel?: string;
  },
  deps: VerifyDeps = DEFAULT_DEPS,
  signal?: AbortSignal,
): Promise<VerifyOutcome> {
  const { kind, baseUrl, apiKey } = input;
  const probed = await deps.probe(
    { type: kind, baseUrl, apiKey },
    signal ? { signal } : {},
  );
  if (!probed.ok) return { status: "server_failed", failure: probed };

  if (kind === "stt") {
    if (probed.protocol === null) return { status: "stt_unknown_protocol" };
    const model =
      classifyModels(probed.entries, "stt").usable[0] ??
      getDefaultSttModel(probed.protocol) ??
      "";
    return { status: "stt_ready", protocol: probed.protocol, model };
  }

  const classified = classifyModels(probed.entries, "llm");
  if (classified.usable.length === 0) {
    return { status: "llm_no_model", excluded: classified.excluded };
  }
  const { model } = chooseWritingModel(input.savedModel, classified);
  return verifyWritingModel(
    { baseUrl, apiKey, model, ...classified },
    deps,
    signal,
  );
}

/** Relance la phrase de test sur un autre modèle choisi à l'écran 3. */
export async function verifyWritingModel(
  input: {
    baseUrl: string;
    apiKey: string;
    model: string;
    usable: string[];
    excluded: ExcludedModel[];
  },
  deps: VerifyDeps = DEFAULT_DEPS,
  signal?: AbortSignal,
): Promise<
  Extract<VerifyOutcome, { status: "llm_ready" | "llm_write_failed" }>
> {
  const { baseUrl, apiKey, model, usable, excluded } = input;
  const written = await deps.writeTest(
    { baseUrl, apiKey, model },
    signal ? { signal } : {},
  );
  return written.ok
    ? { status: "llm_ready", model, usable, excluded }
    : {
        status: "llm_write_failed",
        model,
        reason: written.reason,
        usable,
        excluded,
      };
}
