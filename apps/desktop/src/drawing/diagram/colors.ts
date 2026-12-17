// Couleurs d'un schéma mis au propre (mode Dessin, issue 758), tirées des
// jetons de la palette active. Règle propre aux schémas, décidée le
// 2026-12-12 (la charte ne bouge pas) : `chart-1`, `primary` et `user-ink`
// ont la même valeur dans chaque palette, donc les catégories commencent à
// `chart-2` et `chart-1` passe en avant-dernier, juste avant le rouge.

import {
  type DesignColorSet,
  DesignPalettes,
  type PaletteId,
} from "@syntheo/design-system";

export type DiagramMode = "light" | "dark";

export type DiagramTone = {
  /** Trait, icône, pastille : la teinte pleine. */
  stroke: string;
  /** Fond teinté d'un nœud ou d'un groupe, sur `card`. */
  fill: string;
  /** Fond très léger d'un cadre de groupe, sur `background`. */
  groupFill: string;
};

export type DiagramColors = {
  set: DesignColorSet;
  mode: DiagramMode;
  /** Part de la teinte dans un fond de nœud (10 % en clair, 16 % en sombre). */
  tintRatio: number;
  tones: DiagramTone[];
  userInk: string;
};

const TONE_ORDER = ["chart2", "chart3", "chart4", "chart1", "chart5"] as const;

function channels(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  const full =
    value.length === 3
      ? value
          .split("")
          .map((c) => c + c)
          .join("")
      : value.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** Teinte `tone` posée à `ratio` (0 à 1) sur le fond opaque `ground`. */
export function mixColor(tone: string, ground: string, ratio: number): string {
  const a = channels(tone);
  const b = channels(ground);
  const mixed = a.map((value, i) =>
    Math.round(value * ratio + (b[i] ?? 0) * (1 - ratio)),
  );
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function diagramColors(
  palette: PaletteId,
  mode: DiagramMode,
): DiagramColors {
  const set = DesignPalettes[palette][mode];
  const tintRatio = mode === "light" ? 0.1 : 0.16;
  const groupRatio = mode === "light" ? 0.06 : 0.08;
  return {
    set,
    mode,
    tintRatio,
    userInk: set.userInk,
    tones: TONE_ORDER.map((key) => ({
      stroke: set[key],
      fill: mixColor(set[key], set.card, tintRatio),
      groupFill: mixColor(set[key], set.background, groupRatio),
    })),
  };
}
