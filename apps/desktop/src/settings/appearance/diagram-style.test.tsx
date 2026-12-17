import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Mode Dessin (spec § 9.2 et § 9.8) : style des schémas, Diagramme par
// défaut ; police du style Tableau, Kalam par défaut, Geist au choix.
const mocks = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  set: {} as Record<string, ReturnType<typeof vi.fn>>,
}));

vi.mock("~/settings/queries", () => ({
  useSetSettingValue: (key: string) => (mocks.set[key] ??= vi.fn()),
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) => mocks.values[key],
}));

import { DiagramStyleSettings } from "./diagram-style";

afterEach(() => {
  cleanup();
  mocks.values = {};
  mocks.set = {};
});

describe("réglages des schémas", () => {
  it("coche Diagramme et Kalam par défaut", () => {
    render(<DiagramStyleSettings />);
    expect(
      screen
        .getByRole("radio", { name: /Diagram/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("radio", { name: /Whiteboard/ })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      screen.getByRole("radio", { name: /Kalam/ }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("retombe sur les valeurs par défaut pour une valeur inconnue", () => {
    mocks.values = {
      diagram_style: "excalidraw",
      diagram_tableau_font: "virgil",
    };
    render(<DiagramStyleSettings />);
    expect(
      screen
        .getByRole("radio", { name: /Diagram/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByRole("radio", { name: /Kalam/ }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("enregistre le style et la police choisis", () => {
    mocks.values = {
      diagram_style: "diagramme",
      diagram_tableau_font: "kalam",
    };
    render(<DiagramStyleSettings />);
    fireEvent.click(screen.getByRole("radio", { name: /Whiteboard/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Geist/ }));
    expect(mocks.set.diagram_style).toHaveBeenCalledWith("tableau");
    expect(mocks.set.diagram_tableau_font).toHaveBeenCalledWith("geist");
  });
});
