import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DrawingToolbar } from "./toolbar";

import { messages as frenchMessages } from "~/i18n/locales/fr/messages";

// QA 0.10.0-5 (D-b, D-c) : en français, deux boutons « Annuler » (défaire
// et quitter) et une barre de 723 px dans un cadre de 680. Vrai Lingui,
// vrai catalogue.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

beforeEach(() => {
  i18n.load("fr", frenchMessages);
  i18n.activate("fr");
});
afterEach(cleanup);

function renderFr() {
  return render(
    <I18nProvider i18n={i18n}>
      <DrawingToolbar
        tool="select"
        ink="green"
        mode="light"
        canUndo
        canRedo
        onTool={vi.fn()}
        onInk={vi.fn()}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        onFinish={vi.fn()}
        onCancel={vi.fn()}
      />
    </I18nProvider>,
  );
}

describe("barre d'outils du dessin, en français", () => {
  it("donne des noms distincts à « défaire » et à « quitter sans enregistrer »", () => {
    renderFr();
    expect(screen.getByRole("button", { name: "Défaire" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refaire" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Annuler" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Terminer" })).toBeTruthy();
  });

  it("tient dans le cadre : retour à la ligne, jamais plus large que lui", () => {
    renderFr();
    const bar = screen.getByRole("toolbar");
    expect(bar.className).toContain("flex-wrap");
    expect(bar.className).toContain("max-w-[calc(100%-1rem)]");
    expect(
      screen.getByRole("button", { name: "Sélection (V)" }).className,
    ).toContain("size-7");
  });
});
