// Couleurs de la sélection dans le cadre de dessin (QA 0.10.0-18, D-C3
// bis) : le halo, le cadre pointillé et le bord des poignées dans la couleur
// principale de la palette, nettement visible sur le fond du cadre ; les
// poignées remplies du fond, pour se distinguer du halo.
import { DesignPalettes, type PaletteId } from "@syntheo/design-system";

export function selectionColors(palette: PaletteId, mode: "light" | "dark") {
  const colors = DesignPalettes[palette][mode];
  return { line: colors.primary, handleFill: colors.card };
}
