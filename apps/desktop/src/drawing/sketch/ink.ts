// Les quatre encres du croquis (spec § 2.1). Elles ne suivent pas la palette
// choisie : « verte » reste verte. Elles viennent de la palette Thé vert,
// claire ou sombre selon le fond ; le PNG est toujours en clair.
import { DesignPalettes } from "@syntheo/design-system";

import type { SketchInk } from "./scene";

export type SketchMode = "light" | "dark";

export function inkColor(ink: SketchInk, mode: SketchMode): string {
  const set = DesignPalettes.cha[mode];
  switch (ink) {
    case "green":
      return set.userInk;
    case "black":
      return set.foreground;
    case "red":
      return set.alertForeground;
    case "ochre":
      return set.chart3;
  }
}

/**
 * Fond du PNG enregistré : blanc pur quel que soit le thème, comme
 * l'image du schéma (décision de William, QA 0.10.0-3 ; relevé QA 0.10.0-5).
 */
export const SKETCH_PAPER = "#ffffff";
