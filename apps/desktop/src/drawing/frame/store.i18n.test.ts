import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { drawingAlt } from "./store";

import { messages as frenchMessages } from "~/i18n/locales/fr/messages";

// QA 0.10.0-17 (D-C4) : la ponctuation du texte de remplacement du croquis
// suit la langue, comme celle du schéma (issue 987). Vrai catalogue.
vi.unmock("@lingui/core");
vi.unmock("@lingui/core/macro");

const SCENE = {
  version: 1 as const,
  width: 680,
  height: 300,
  elements: [
    {
      id: "t",
      type: "text" as const,
      ink: "green" as const,
      x: 10,
      y: 10,
      text: "Postes",
    },
  ],
};

afterEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

describe("texte de remplacement du croquis, selon la langue", () => {
  it("en anglais : pas d'espace avant les deux-points", () => {
    i18n.load("en", {});
    i18n.activate("en");
    expect(drawingAlt(SCENE)).toBe("Drawing: Postes");
    expect(drawingAlt({ ...SCENE, elements: [] })).toBe("Drawing");
  });

  it("en français : espace insécable avant les deux-points", () => {
    i18n.load("fr", frenchMessages);
    i18n.activate("fr");
    expect(drawingAlt(SCENE)).toBe("Dessin : Postes");
    expect(drawingAlt({ ...SCENE, elements: [] })).toBe("Dessin");
  });
});
