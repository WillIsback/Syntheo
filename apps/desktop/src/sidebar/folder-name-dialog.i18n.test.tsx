import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FolderNameDialog } from "./folder-name-dialog";

import { messages as englishMessages } from "~/i18n/locales/en/messages";
import { messages as frenchMessages } from "~/i18n/locales/fr/messages";

// Issue 821 : un nom de plus de 80 caractères était refusé par « Saisissez un
// nom de dossier valide. », sans dire pourquoi. Vrai Lingui, vrais catalogues.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

afterEach(() => {
  cleanup();
  i18n.activate("en");
});

function submitName(locale: "en" | "fr", name: string) {
  i18n.load(locale, locale === "fr" ? frenchMessages : englishMessages);
  i18n.activate(locale);
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <I18nProvider i18n={i18n}>
      <FolderNameDialog
        open
        title="Nouveau dossier"
        confirmLabel="Créer"
        onSubmit={onSubmit}
        onOpenChange={vi.fn()}
      />
    </I18nProvider>,
  );
  const input = screen.getByRole("textbox");
  fireEvent.change(input, { target: { value: name } });
  fireEvent.submit(input.closest("form")!);
  return onSubmit;
}

describe("FolderNameDialog : nom trop long", () => {
  it("dit la longueur maximale en français", () => {
    const onSubmit = submitName("fr", "a".repeat(81));
    expect(
      screen.getByText("Un nom de dossier compte au plus 80 caractères."),
    ).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("states the maximum length in English", () => {
    submitName("en", "a".repeat(81));
    expect(
      screen.getByText("A folder name can be at most 80 characters long."),
    ).toBeTruthy();
  });

  it("garde le message général pour un autre nom refusé, et accepte 80 caractères", () => {
    submitName("fr", "..");
    expect(
      screen.getByText("Saisissez un nom de dossier valide."),
    ).toBeTruthy();
    cleanup();
    const onSubmit = submitName("fr", "a".repeat(80));
    expect(onSubmit).toHaveBeenCalledWith("a".repeat(80));
  });
});
