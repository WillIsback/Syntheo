import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerSummaryCard } from "./server-summary";

import { messages as frMessages } from "~/i18n/locales/fr/messages";

// Issue 945 : le message français doit renvoyer vers le bouton qui existe
// sous politique. Rendu avec le vrai Lingui et le catalogue compilé.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

const mocks = vi.hoisted(() => ({
  connection: {} as Record<string, unknown>,
  managed: new Set<string>(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("./paste-key-offer", () => ({ PasteKeyOffer: () => null }));
vi.mock("./server-connection", () => ({
  useServerConnection: () => mocks.connection,
}));
vi.mock("~/settings/managed", () => ({
  useManagedSettingIds: () => mocks.managed,
  useIntelligenceDisabled: () => ({ managed: false, blocked: false }),
}));

const refused = {
  status: "failed",
  failure: { ok: false, reason: "unauthorized", status: 401 },
};

function renderFr() {
  return render(
    <I18nProvider i18n={i18n}>
      <ServerSummaryCard kind="llm" model="m" />
    </I18nProvider>,
  );
}

beforeEach(() => {
  i18n.load("fr", frMessages);
  i18n.activate("fr");
  mocks.connection = {
    baseUrl: "https://serveur.exemple.fr/v1",
    apiKey: "sk-cle-fictive",
    providerId: "custom",
    state: refused,
  };
});

afterEach(cleanup);

it("imposé, clé refusée : le message français renvoie vers « Saisir la clé »", () => {
  mocks.managed = new Set([
    "ai_provider:llm:custom",
    "current_llm_provider",
    "current_llm_model",
  ]);
  renderFr();
  const alert = screen.getByRole("alert").textContent ?? "";
  expect(alert).toContain("puis cliquez sur « Saisir la clé ».");
  expect(alert).not.toContain("Modifier");
  expect(screen.getByRole("button", { name: "Saisir la clé" })).toBeTruthy();
});

it("sans politique, clé refusée : le message français renvoie vers « Modifier »", () => {
  mocks.managed = new Set();
  renderFr();
  const alert = screen.getByRole("alert").textContent ?? "";
  expect(alert).toContain("puis cliquez sur « Modifier ».");
  expect(screen.getByRole("button", { name: "Modifier" })).toBeTruthy();
});
