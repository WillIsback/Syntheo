// Libellés traduits dessinés dans le schéma (capitales au-dessus du titre,
// légende de provenance) et noms des types, pour l'écran comme pour le PNG.
import { t } from "@lingui/core/macro";

import type { DiagramType } from "../describe/diagram-schema";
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
