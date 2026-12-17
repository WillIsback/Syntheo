import { describe, expect, it } from "vitest";

import {
  effectiveStyle,
  normalizeDiagramStyle,
  normalizeTableauFont,
} from "./preferences";

describe("préférences des schémas", () => {
  it("normalise les valeurs enregistrées", () => {
    expect(normalizeDiagramStyle("tableau")).toBe("tableau");
    expect(normalizeDiagramStyle(undefined)).toBe("diagramme");
    expect(normalizeDiagramStyle("autre")).toBe("diagramme");
    expect(normalizeTableauFont("geist")).toBe("geist");
    expect(normalizeTableauFont(null)).toBe("kalam");
  });

  it("le style forcé d'un schéma l'emporte sur la préférence", () => {
    expect(effectiveStyle(null, "tableau")).toBe("tableau");
    expect(effectiveStyle("diagramme", "tableau")).toBe("diagramme");
    expect(effectiveStyle("tableau", "diagramme")).toBe("tableau");
  });
});
