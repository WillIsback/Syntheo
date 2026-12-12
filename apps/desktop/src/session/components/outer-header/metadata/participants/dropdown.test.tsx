import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ParticipantDropdown } from "./dropdown";

import { messages as enMessages } from "~/i18n/locales/en/messages";
import { messages as frMessages } from "~/i18n/locales/fr/messages";

// Le libellé doit passer par le vrai Lingui et le catalogue compilé.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

function renderNewOption(name: string) {
  return render(
    <I18nProvider i18n={i18n}>
      <ParticipantDropdown
        floatingRef={() => {}}
        floatingStyles={{}}
        options={[{ id: "new", name, isNew: true }]}
        selectedIndex={0}
        onSelect={() => {}}
        onHover={() => {}}
      />
    </I18nProvider>,
  );
}

describe("ParticipantDropdown", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = () => {};
  });

  afterEach(() => {
    cleanup();
  });

  it("propose d'ajouter un nouveau participant en français", () => {
    i18n.load("fr", frMessages);
    i18n.activate("fr");

    renderNewOption("Alice");

    expect(screen.getByRole("button").textContent).toBe(
      "Ajouter «\u00a0Alice\u00a0»",
    );
  });

  it("garde le libellé anglais en anglais", () => {
    i18n.load("en", enMessages);
    i18n.activate("en");

    renderNewOption("Alice");

    expect(screen.getByRole("button").textContent).toBe('Add "Alice"');
  });
});
