import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LlmServerCard } from "./server-card";

// Issue 908 : serveur https connecté, puis autorité de certification
// retirée. La sonde gardée en cache affichait encore « Connecté », et la
// vérification du modèle échouait avec « Unknown error ». La carte refait
// la sonde (qui reconnaît le certificat, issue 900) avant de parler du
// modèle, et n'affiche jamais de texte anglais brut.

const mocks = vi.hoisted(() => ({
  server: {} as Record<string, unknown>,
  health: {} as Record<string, unknown>,
  test: vi.fn(),
}));

vi.mock("./use-llm-server", () => ({
  PROVIDER_ID: "custom",
  useLlmServer: () => mocks.server,
}));

vi.mock("./health", () => ({
  useConnectionHealth: () => mocks.health,
}));

vi.mock("~/settings/ai/shared/server-summary", () => ({
  ServerSummaryCard: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("~/settings/ai/shared/persist-selection", () => ({
  PersistAiSelection: () => null,
}));

vi.mock("~/settings/queries", () => ({ useSetSettingValue: () => vi.fn() }));
vi.mock("~/shared/config", () => ({ useConfigValues: () => ({}) }));

const CONNECTED = {
  status: "connected",
  latencyMs: 5,
  protocol: "openai",
  models: ["modele-redacteur"],
  entries: [{ id: "modele-redacteur" }],
};

function server(state: unknown, checkedAt: number) {
  return {
    state,
    model: "modele-redacteur",
    defaultModel: "modele-redacteur",
    modelManaged: false,
    persistDefault: false,
    connectedLabel: undefined,
    connection: { test: mocks.test, checkedAt },
  };
}

beforeEach(() => {
  mocks.test.mockReset();
});

afterEach(cleanup);

it("tests the server again when the model fails after a cached probe, and waits for it", () => {
  mocks.server = server(CONNECTED, 1_000);
  mocks.health = { status: "error", failedAt: 2_000 };

  const view = render(<LlmServerCard />);
  view.rerender(<LlmServerCard />);

  expect(mocks.test).toHaveBeenCalledOnce();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("leaves the certificate message to the server card once the new probe fails", () => {
  mocks.server = server(
    { status: "failed", failure: { ok: false, kind: "certificate" } },
    3_000,
  );
  mocks.health = { status: "error", failedAt: 2_000 };

  render(<LlmServerCard />);

  expect(mocks.test).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("speaks of the model only once a fresh probe confirmed the server, in French", () => {
  mocks.server = server(CONNECTED, 3_000);
  mocks.health = { status: "error", failedAt: 2_000 };

  render(<LlmServerCard />);

  expect(mocks.test).not.toHaveBeenCalled();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("The selected model did not answer.");
  expect(alert.textContent).not.toContain("Unknown error");
});

it("keeps the server's own explanation when it gives one", () => {
  mocks.server = server(CONNECTED, 3_000);
  mocks.health = {
    status: "error",
    failedAt: 2_000,
    message: "invalid_model",
  };

  render(<LlmServerCard />);

  expect(screen.getByRole("alert").textContent).toBe(
    "The selected model did not answer: invalid_model",
  );
});
