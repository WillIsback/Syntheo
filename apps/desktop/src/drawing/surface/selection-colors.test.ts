import { describe, expect, it } from "vitest";

import { DesignPalettes, PALETTE_IDS } from "@syntheo/design-system";

import { inkColor } from "../sketch/ink";
import { SKETCH_INKS } from "../sketch/scene";
import { selectionColors } from "./selection-colors";

// QA 0.10.0-18 (D-C3 bis) : le halo de sélection était dessiné en « accent »,
// une teinte de fond (1,19:1 sur le cadre). Il doit se voir : 3:1 au moins
// sur le fond du cadre (« card »), dans chaque palette, clair et sombre.
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("couleurs de la sélection dans le cadre", () => {
  for (const palette of PALETTE_IDS) {
    for (const mode of ["light", "dark"] as const) {
      it(`${palette}, ${mode} : le halo se voit sur le fond`, () => {
        const colors = selectionColors(palette, mode);
        const card = DesignPalettes[palette][mode].card;
        expect(contrast(colors.line, card)).toBeGreaterThanOrEqual(3);
        // Les poignées : remplies du fond, bordées de la couleur du halo.
        expect(colors.handleFill).toBe(card);
      });
    }
  }
});

// QA 0.10.0-19 (point 4) : l'encre verte est la couleur principale ; une
// sélection de cette couleur disparaissait sur un élément vert. La
// sélection n'est aucune des encres, et un liseré du fond la sépare du
// trait : il se lit sur le fond comme chaque encre.
describe("sélection distincte des encres", () => {
  for (const mode of ["light", "dark"] as const) {
    it(`${mode} : ni encre, ni confondue avec une encre`, () => {
      const colors = selectionColors("cha", mode);
      const card = DesignPalettes.cha[mode].card;
      for (const ink of SKETCH_INKS) {
        const color = inkColor(ink, mode);
        expect(colors.line.toLowerCase(), ink).not.toBe(color.toLowerCase());
        // Le liseré (fond) se détache de chaque encre.
        expect(contrast(colors.gap, color), ink).toBeGreaterThanOrEqual(3);
      }
      expect(colors.gap).toBe(card);
    });
  }
});
