// Couleurs de la sélection dans le cadre de dessin (QA 0.10.0-18 et -19) :
// le halo, le cadre pointillé et le bord des poignées en bleu (« chart2 »),
// qui n'est aucune des quatre encres (le vert du croquis est la couleur
// principale) et se voit sur le fond du cadre ; un liseré du fond sépare le
// halo du trait ; les poignées sont remplies du fond.
import { DesignPalettes, type PaletteId } from "@syntheo/design-system";

export function selectionColors(palette: PaletteId, mode: "light" | "dark") {
  const colors = DesignPalettes[palette][mode];
  return { line: colors.chart2, gap: colors.card, handleFill: colors.card };
}
