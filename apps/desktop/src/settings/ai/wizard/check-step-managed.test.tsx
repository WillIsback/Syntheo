import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerWizardDialog } from "./dialog";

// Issue 916 : l'assistant de synthèse sous politique d'administration. Ce
// qui est imposé ne se change pas : ni l'adresse, ni le modèle, qui passe
// seul la phrase de test ; la clé se saisit toujours.

const IMPOSED = "modele-synthese-8b";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  verifyWritingModel: vi.fn(),
  applyWizardWrites: vi.fn(async () => undefined),
  managed: new Set<string>(),
  config: {} as Record<string, unknown>,
  baseUrl: "",
}));

vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => "linux" }));
vi.mock("./verify", () => ({
  verifyServer: mocks.verify,
  verifyWritingModel: mocks.verifyWritingModel,
}));
vi.mock("./writes", async (original) => ({
  ...(await original<typeof import("./writes")>()),
  applyWizardWrites: mocks.applyWizardWrites,
}));
vi.mock("~/settings/providers", () => ({
  setAiProvider: vi.fn(),
  useAiProvidersState: () => ({
    isReady: true,
    providers: mocks.baseUrl
      ? {
          "llm:custom": {
            type: "llm",
            base_url: mocks.baseUrl,
            api_key: "ancienne",
          },
        }
      : {},
  }),
}));
vi.mock("~/settings/queries", () => ({
  setSettingValues: vi.fn(),
  useSettingsReady: () => true,
}));
vi.mock("~/settings/ai/shared/cleartext-confirmations", () => ({
  confirmCleartextUrl: vi.fn(),
}));
vi.mock("~/settings/setting-focus", () => ({
  requestSettingFocus: vi.fn(),
}));
vi.mock("~/settings/ai/shared/server-connection", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("~/settings/ai/shared/server-connection")
  >()),
  useServerConnection: () => ({
    baseUrl: mocks.baseUrl,
    apiKey: "",
    providerId: "custom",
  }),
}));
vi.mock("~/settings/managed", () => ({
  useManagedSettingIds: () => mocks.managed,
}));
vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) => mocks.config[key],
}));
vi.mock("~/stt/on-device", () => ({
  useOnDeviceStatus: () => ({ data: { allowed: true } }),
}));

function renderAtCheckStep() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerWizardDialog kind="llm" onClose={() => {}} />
    </QueryClientProvider>,
  );
  if (!mocks.managed.has("ai_provider:llm:custom")) {
    fireEvent.change(screen.getByLabelText("Address"), {
      target: { value: "https://synthese.exemple.fr/v1" },
    });
  }
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "k" } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.managed = new Set();
  mocks.config = { current_llm_model: IMPOSED };
  mocks.baseUrl = "";
});
afterEach(cleanup);

it("modèle imposé : vérifié seul, sans choix, jamais écrit", async () => {
  mocks.managed = new Set(["current_llm_model"]);
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: IMPOSED,
    usable: [IMPOSED, "modele-libre-4b"],
    excluded: [],
  });
  renderAtCheckStep();

  await screen.findByText("All set");
  expect(mocks.verify).toHaveBeenCalledWith(
    expect.objectContaining({ imposedModel: IMPOSED }),
    undefined,
    expect.anything(),
  );
  expect(screen.queryByText("Model that will write your summaries")).toBeNull();
  expect(screen.queryByRole("radio")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() => expect(mocks.applyWizardWrites).toHaveBeenCalled());
  const [writes] = mocks.applyWizardWrites.mock.calls[0] as unknown as [
    { settings: Record<string, unknown> },
  ];
  expect(writes.settings).toEqual({ current_llm_provider: "custom" });
});

it("modèle imposé qui ne rédige pas : pas d'autre modèle proposé, l'administrateur est nommé", async () => {
  mocks.managed = new Set(["current_llm_model"]);
  mocks.verify.mockResolvedValue({
    status: "llm_write_failed",
    model: IMPOSED,
    reason: "no_text",
    usable: [IMPOSED, "modele-libre-4b"],
    excluded: [],
  });
  renderAtCheckStep();

  await screen.findByText(/set by your administrator did not write/);
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.queryByText(/Choose another one/)).toBeNull();
  expect(screen.getByRole("button", { name: "Save anyway" })).toBeTruthy();
});

it("adresse et modèle imposés : seule la clé est écrite", async () => {
  mocks.managed = new Set([
    "ai_provider:llm:custom",
    "current_llm_provider",
    "current_llm_model",
  ]);
  mocks.baseUrl = "https://synthese.exemple.fr/v1";
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: IMPOSED,
    usable: [IMPOSED],
    excluded: [],
  });
  renderAtCheckStep();

  await screen.findByText("All set");
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() => expect(mocks.applyWizardWrites).toHaveBeenCalled());
  const [writes] = mocks.applyWizardWrites.mock.calls[0] as unknown as [
    {
      settings: Record<string, unknown>;
      provider: { changes: Record<string, unknown> };
    },
  ];
  expect(writes.settings).toEqual({});
  expect(writes.provider.changes).toEqual({ api_key: "k" });
});
