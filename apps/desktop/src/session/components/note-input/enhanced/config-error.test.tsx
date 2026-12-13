import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { openNew, openServerWizard } = vi.hoisted(() => ({
  openNew: vi.fn(),
  openServerWizard: vi.fn(),
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (selector: (state: { openNew: typeof openNew }) => unknown) =>
    selector({ openNew }),
}));

vi.mock("~/settings/ai/wizard/open", () => ({ openServerWizard }));

import { ConfigError } from "./config-error";

describe("ConfigError", () => {
  afterEach(() => {
    cleanup();
    openNew.mockReset();
    openServerWizard.mockReset();
  });

  // Issue 949 : serveur sans clé que la sonde voit refuser. Seule la clé
  // manque : le texte le dit, et le bouton mène à sa saisie.
  it("says only the key is missing and leads to it", () => {
    render(<ConfigError keyMissing />);

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("The summary server needs a key");
    expect(alert.textContent).not.toContain("Set up AI summaries");
    expect(
      screen.queryByRole("button", { name: "Set up the model" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Enter the key" }));
    expect(openServerWizard).toHaveBeenCalledWith("llm", { step: "key" });
    expect(openNew).not.toHaveBeenCalled();
  });

  it("sends the user to the model settings, without any Pro offer", () => {
    render(<ConfigError />);

    expect(screen.getByRole("alert")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Get Pro" })).toBeNull();
    // Issue 622 : textes sources en anglais (l'interface anglaise affichait
    // du français).
    expect(screen.getByRole("alert").textContent).toContain(
      "Connect a summary server to generate a summary of this transcript.",
    );

    fireEvent.click(screen.getByRole("button", { name: "Set up the model" }));
    expect(openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "intelligence" },
    });
  });
});
