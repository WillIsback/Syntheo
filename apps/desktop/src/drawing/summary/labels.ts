// Libellés traduits dessinés dans le schéma (capitales au-dessus du titre,
// légende de provenance) et noms des types, pour l'écran comme pour le PNG.
import { t } from "@lingui/core/macro";

import type { Diagram, DiagramType } from "../describe/diagram-schema";
import type { DiagramLabels } from "../diagram/paint";

export function diagramTypeName(type: DiagramType): string {
  switch (type) {
    case "processus":
      return t`Process`;
    case "organigramme":
      return t`Org chart`;
    case "flux":
      return t`Flow`;
  }
}

export function diagramLabels(type: DiagramType): DiagramLabels {
  return {
    kicker: t`Diagram · ${diagramTypeName(type)}`,
    legendSketch: t`Your sketch`,
    legendAdded: t`Added by Syntheo`,
  };
}

const MAX_ALT = 160;

/** Texte de remplacement du PNG : titre, sinon libellés des nœuds. */
export function diagramAlt(
  model: Diagram,
  options: { provisional?: boolean } = {},
): string {
  // Issue 984 : le schéma provisoire (tiré du seul croquis) le dit.
  const prefix = options.provisional
    ? t`Provisional diagram`
    : t`Tidied-up diagram`;
  // QA 0.10.0-12 : un retour à la ligne dans ![alt](…) casserait l'image
  // dans le Markdown de la note.
  const words = (
    model.title.trim()
      ? [model.title.trim()]
      : model.nodes.map((node) => node.label)
  ).map((word) => word.replace(/\s+/g, " ").trim());
  if (!words.length) return prefix;
  // Issue 987 : la ponctuation suit la langue (espace insécable en français).
  const list = words.join(", ");
  const alt = options.provisional
    ? t`Provisional diagram: ${list}`
    : t`Tidied-up diagram: ${list}`;
  return alt.length > MAX_ALT ? `${alt.slice(0, MAX_ALT - 1)}…` : alt;
}
