import { i18n } from "@lingui/core";
import { afterEach, expect, it, vi } from "vitest";

import { getSummaryKeyMissingMessage } from "./summary-key";

import { messages as frMessages } from "~/i18n/locales/fr/messages";

// Issue 956 : le toast de la capsule parle de « synthèse », comme le bouton
// « Générer la synthèse ». Rendu avec le vrai catalogue compilé.
vi.unmock("@lingui/core/macro");

vi.mock("~/ai/hooks", () => ({
  isLLMKeyMissing: () => false,
  useLLMConnectionStatus: () => ({}),
}));
vi.mock("~/settings/ai/wizard/open", () => ({ openServerWizard: vi.fn() }));

afterEach(() => {
  i18n.activate("en");
});

it("says « synthèse » in French", () => {
  i18n.load("fr", frMessages);
  i18n.activate("fr");
  expect(getSummaryKeyMissingMessage()).toBe(
    "Le serveur de synthèse demande une clé. Saisissez-la pour obtenir la synthèse.",
  );
});
