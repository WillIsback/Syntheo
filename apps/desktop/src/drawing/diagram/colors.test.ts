import { describe, expect, it } from "vitest";

import { DesignPalettes } from "@syntheo/design-system";

import { diagramColors, mixColor } from "./colors";

describe("mixColor", () => {
  it("renvoie le fond à 0 % et la teinte à 100 %", () => {
    const { card, primary } = DesignPalettes.cha.light;
    expect(mixColor(primary, card, 0).toLowerCase()).toBe(card.toLowerCase());
    expect(mixColor(primary, card, 1).toLowerCase()).toBe(
      primary.toLowerCase(),
    );
  });

  it("mélange canal par canal et arrondit", () => {
    const tone = DesignPalettes.cha.light.chart2;
    const ground = DesignPalettes.cha.light.card;
    const mixed = mixColor(tone, ground, 0.5);
    const channel = (hex: string, i: number) =>
      parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
    for (let i = 0; i < 3; i++) {
      expect(channel(mixed, i)).toBe(
        Math.round((channel(tone, i) + channel(ground, i)) / 2),
      );
    }
  });
});

describe("diagramColors", () => {
  it("fait commencer les catégories à chart-2 et passer chart-1 avant le rouge", () => {
    const set = DesignPalettes.cha.light;
    const colors = diagramColors("cha", "light");
    expect(colors.tones.map((tone) => tone.stroke)).toEqual([
      set.chart2,
      set.chart3,
      set.chart4,
      set.chart1,
      set.chart5,
    ]);
  });

  it("applique la même règle aux autres palettes, en sombre", () => {
    const set = DesignPalettes.fuji.dark;
    const colors = diagramColors("fuji", "dark");
    expect(colors.tones[0]?.stroke).toBe(set.chart2);
    expect(colors.tones[3]?.stroke).toBe(set.chart1);
    expect(colors.userInk).toBe(set.userInk);
  });

  it("teinte les fonds plus fort en sombre qu'en clair", () => {
    const light = diagramColors("cha", "light");
    const dark = diagramColors("cha", "dark");
    expect(light.tintRatio).toBeLessThan(dark.tintRatio);
    expect(light.tones[0]?.fill).toBe(
      mixColor(
        DesignPalettes.cha.light.chart2,
        DesignPalettes.cha.light.card,
        light.tintRatio,
      ),
    );
  });
});
