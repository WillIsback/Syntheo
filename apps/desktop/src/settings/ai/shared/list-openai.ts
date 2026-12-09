import { Effect, pipe, Schema } from "effect";

import {
  DEFAULT_RESULT,
  extractMetadataMap,
  fetchJson,
  type ListModelsResult,
  type ModelIgnoreReason,
  partition,
  REQUEST_TIMEOUT,
  shouldIgnoreCommonKeywords,
  sortModelsByRecency,
} from "./list-common";
import { type ListedModel, toListedModel } from "./model-capabilities";

const OpenAIModelSchema = Schema.Struct({
  data: Schema.Array(
    // Un champ de métadonnées inattendu ne doit pas faire tomber la liste.
    Schema.Struct({
      id: Schema.String,
      type: Schema.optional(Schema.Unknown),
      capability: Schema.optional(Schema.Unknown),
      owned_by: Schema.optional(Schema.Unknown),
      task: Schema.optional(Schema.Unknown),
    }),
  ),
});

// Un serveur on-prem expose les modèles qu'il sert : aucun n'est écarté par
// les heuristiques propres au catalogue OpenAI (anciens, datés, gpt-4o-*) ;
// seuls les modèles d'embedding, d'audio ou d'image le sont.
export function listCustomModels(
  baseUrl: string,
  apiKey: string,
): Promise<ListModelsResult> {
  if (!baseUrl) {
    return Promise.resolve(DEFAULT_RESULT);
  }

  return pipe(
    fetchJson(
      `${baseUrl}/models`,
      apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    ),
    Effect.andThen((json) =>
      Schema.decodeUnknownEffect(OpenAIModelSchema)(json),
    ),
    Effect.map(({ data }) => processCustomModels(data)),
    Effect.timeout(REQUEST_TIMEOUT),
    Effect.catch(() => Effect.succeed(DEFAULT_RESULT)),
    Effect.runPromise,
  );
}

export function processCustomModels(
  data: readonly unknown[],
): ListModelsResult {
  const entries = data
    .map(toListedModel)
    .filter((entry): entry is ListedModel => entry !== null);
  const result = partition(
    entries,
    (model) => {
      const reasons: ModelIgnoreReason[] = [];
      if (shouldIgnoreCommonKeywords(model.id)) {
        reasons.push("common_keyword");
      }
      return reasons.length > 0 ? reasons : null;
    },
    (model) => model.id,
  );

  return {
    models: sortModelsByRecency(result.models),
    ignored: result.ignored,
    metadata: extractMetadataMap(
      entries,
      (model) => model.id,
      () => ({ input_modalities: ["text"] }),
    ),
    entries,
  };
}
