// Raisonnement bas des passes du Dessin (mise au propre, Illustrer),
// décision de William, quel que soit le réglage de la connexion. Il passe
// par le middleware de l'issue 866 : un serveur qui refuse le niveau en 400
// reçoit une relance sans lui, et le refus est retenu (QA 0.10.0-26, K2).
import { type LanguageModel, wrapLanguageModel } from "ai";

import { modelBaseOf } from "~/ai/model-base";
import { reasoningEffortMiddleware } from "~/ai/reasoning-effort";

export function withLowReasoning(
  model: LanguageModel,
  providerId: string,
): LanguageModel {
  if (typeof model === "string") return model;
  // Le modèle de la connexion sans le niveau du réglage : sur le modèle
  // enveloppé, ce niveau s'appliquait en dernier et écrasait « low » (QA
  // 0.10.0-27, K4a). Le refus est retenu pour la vraie connexion.
  const base = modelBaseOf(model);
  return wrapLanguageModel({
    model: base?.model ?? model,
    middleware: reasoningEffortMiddleware(
      providerId,
      base?.connection ?? `${model.provider}|${model.modelId}`,
      "low",
    ),
  });
}
