import type { LabelFont } from "./paint";
// Préférences des schémas mis au propre (spec § 9.2 et § 9.8) : style
// Diagramme par défaut, Tableau au choix ; libellés du Tableau en Kalam par
// défaut, Geist au choix. Un schéma peut forcer son style (`scene.style`).
import { DIAGRAM_STYLES, type DiagramStyle } from "./scene";

export const TABLEAU_FONTS = [
  "kalam",
  "geist",
] as const satisfies readonly LabelFont[];

export function normalizeDiagramStyle(value: unknown): DiagramStyle {
  return DIAGRAM_STYLES.includes(value as DiagramStyle)
    ? (value as DiagramStyle)
    : "diagramme";
}

export function normalizeTableauFont(value: unknown): LabelFont {
  return TABLEAU_FONTS.includes(value as LabelFont)
    ? (value as LabelFont)
    : "kalam";
}

/** Style affiché : celui que le schéma force, sinon la préférence. */
export function effectiveStyle(
  forced: DiagramStyle | null,
  preferred: DiagramStyle,
): DiagramStyle {
  return forced ?? preferred;
}
