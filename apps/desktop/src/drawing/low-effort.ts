// Raisonnement bas des passes du Dessin (mise au propre, Illustrer),
// décision de William, quel que soit le réglage de la connexion. Il passe
// par le middleware de l'issue 866 : un serveur qui refuse le niveau en 400
// reçoit une relance sans lui, et le refus est retenu (QA 0.10.0-26, K2).
import { type LanguageModel, wrapLanguageModel } from "ai";

import { reasoningEffortMiddleware } from "~/ai/reasoning-effort";

export function withLowReasoning(
  model: LanguageModel,
  providerId: string,
): LanguageModel {
  if (typeof model === "string" || model.specificationVersion !== "v3") {
    return model;
  }
  // Sans l'adresse du serveur ici : le refus est retenu par fournisseur
  // et modèle, pour le seul niveau bas.
  const connection = `${model.provider}|${model.modelId}`;
  return wrapLanguageModel({
    model,
    middleware: reasoningEffortMiddleware(providerId, connection, "low"),
  });
}
