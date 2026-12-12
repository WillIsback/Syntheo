// Mise en page d'un schéma mis au propre (spec § 5) : la couche 1 réparée
// devient la scène que dessine le moteur. Processus et organigramme par
// gabarits maison, flux par elkjs chargé à la demande.
import type { Diagram } from "../describe/diagram-schema";
import type { DiagramScene } from "../diagram/scene";
import type { LayoutOptions } from "./common";
import { layoutFlux } from "./flux";
import { layoutOrganigramme } from "./organigramme";
import { layoutProcessus } from "./processus";

export type { LayoutOptions } from "./common";

export async function layoutDiagram(
  diagram: Diagram,
  options: LayoutOptions,
): Promise<DiagramScene> {
  switch (diagram.type) {
    case "processus":
      return layoutProcessus(diagram, options);
    case "organigramme":
      return layoutOrganigramme(diagram, options);
    case "flux":
      return layoutFlux(diagram, options);
  }
}
