import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 916 : la politique d'administration impose le serveur de synthèse
// comme celui de transcription. La carte dit ce qui est imposé et ne fige
// que cela ; la clé d'API se saisit toujours sous « Avancé ».

const BASE = "https://synthese.exemple.fr/v1";
const ENTRIES = [{ id: "modele-synthese-8b" }, { id: "modele-libre-4b" }];

const mocks = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  managed: new Set<string>(),
  persisted: [] as Array<{ provider?: string; model?: string }>,
  setSettingValues: vi.fn(),
  listCustomModels: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) => mocks.config[key],
  useConfigValues: (keys: readonly string[]) =>
    Object.fromEntries(keys.map((key) => [key, mocks.config[key]])),
}));

vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
  useSettingsReady: () => true,
  useSetSettingValue: () => vi.fn(),
  useSetSettingValues: () => mocks.setSettingValues,
}));

vi.mock("~/settings/managed", () => ({
  useIsManagedSetting: (id: string) => mocks.managed.has(id),
  useManagedSettingIds: () => mocks.managed,
  useIntelligenceDisabled: () => ({ managed: false, blocked: false }),
}));

vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => ({
    providerId: "custom",
    state: {
      status: "connected",
      latencyMs: 5,
      protocol: "openai",
      models: ENTRIES.map((entry) => entry.id),
      entries: ENTRIES,
    },
    baseUrl: BASE,
    apiKey: "",
    disabled: false,
    checkedAt: 0,
    test: vi.fn(),
  }),
}));

vi.mock("~/settings/ai/shared/server-address", () => ({
  ServerAddressForm: ({
    managed,
    selectionManaged,
  }: {
    managed?: boolean;
    selectionManaged?: boolean;
  }) => (
    <>
      <span
        data-testid="address-form"
        data-managed={String(!!managed)}
        data-selection-managed={String(!!selectionManaged)}
      />
      {/* Champ « API key » du formulaire réel, jamais figé. */}
      <input aria-label="API key" />
    </>
  ),
}));

vi.mock("~/settings/ai/shared/persist-selection", () => ({
  PersistAiSelection: (props: { provider?: string; model?: string }) => {
    mocks.persisted.push({ provider: props.provider, model: props.model });
    return null;
  },
}));

vi.mock("~/settings/ai/shared/paste-key-offer", () => ({
  PasteKeyOffer: () => null,
}));

vi.mock("~/settings/ai/shared/list-openai", () => ({
  listCustomModels: mocks.listCustomModels,
}));

vi.mock("./health", () => ({
  useConnectionHealth: () => ({ status: "ok" }),
}));

vi.mock("./image-input-setting", () => ({
  ImageInputSetting: () => null,
}));

import { LlmAdvanced } from "./advanced";
import { LlmServerCard } from "./server-card";

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LlmServerCard />
      <LlmAdvanced />
    </QueryClientProvider>,
  );
}

async function modelRadios() {
  await waitFor(() =>
    expect(screen.getAllByRole("radio", { name: /modele-/ })).toHaveLength(2),
  );
  return screen.getAllByRole("radio", {
    name: /modele-/,
  }) as HTMLButtonElement[];
}

function addressForm() {
  return screen.getByTestId("address-form");
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.persisted = [];
  mocks.managed = new Set();
  mocks.config = {
    current_llm_provider: "custom",
    current_llm_model: "modele-synthese-8b",
  };
  mocks.setSettingValues.mockResolvedValue(undefined);
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: ENTRIES,
  });
});
afterEach(cleanup);

describe("LlmServerCard sous politique d'administration", () => {
  it("politique complète : tout est figé, rien n'est écrit, la clé se saisit", async () => {
    mocks.managed = new Set([
      "ai_provider:llm:custom",
      "current_llm_provider",
      "current_llm_model",
    ]);
    setup();

    expect(screen.getByTestId("llm-server-managed").textContent).toBe(
      "Set by your administrator.",
    );
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(addressForm().getAttribute("data-managed")).toBe("true");
    expect(addressForm().getAttribute("data-selection-managed")).toBe("true");
    const radios = await modelRadios();
    expect(radios.map((radio) => radio.disabled)).toEqual([true, true]);
    fireEvent.click(radios[1]!);
    expect(mocks.setSettingValues).not.toHaveBeenCalled();
    expect(mocks.persisted).toEqual([]);
    expect(screen.getByRole("textbox", { name: "API key" })).toBeTruthy();
  });

  it("adresse seule : la mention le dit, le modèle reste au choix", async () => {
    mocks.managed = new Set(["ai_provider:llm:custom"]);
    setup();

    expect(screen.getByTestId("llm-server-managed").textContent).toBe(
      "Set by your administrator: server address.",
    );
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(addressForm().getAttribute("data-managed")).toBe("true");
    expect(addressForm().getAttribute("data-selection-managed")).toBe("false");
    const radios = await modelRadios();
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false]);
    fireEvent.click(radios[1]!);
    expect(mocks.setSettingValues).toHaveBeenCalledWith({
      current_llm_provider: "custom",
      current_llm_model: "modele-libre-4b",
      current_llm_reasoning_effort: "default",
    });
  });

  it("modèle seul : modèle imposé affiché et figé, le reste modifiable", async () => {
    mocks.managed = new Set(["current_llm_model"]);
    // Le modèle imposé est affiché même sans fournisseur enregistré ; le
    // fournisseur s'enregistre, jamais le modèle.
    mocks.config = { current_llm_model: "modele-synthese-8b" };
    setup();

    expect(screen.getByTestId("llm-server-managed").textContent).toBe(
      "Set by your administrator: model.",
    );
    expect(addressForm().getAttribute("data-managed")).toBe("false");
    expect(addressForm().getAttribute("data-selection-managed")).toBe("true");
    const radios = await modelRadios();
    expect(radios.map((radio) => radio.disabled)).toEqual([true, true]);
    expect(radios[0]!.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(radios[1]!);
    expect(mocks.setSettingValues).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(mocks.persisted).toContainEqual({
        provider: "custom",
        model: undefined,
      }),
    );
    expect(mocks.persisted.every((entry) => entry.model === undefined)).toBe(
      true,
    );
  });

  it("fournisseur seul : le modèle se choisit sans réécrire le fournisseur", async () => {
    mocks.managed = new Set(["current_llm_provider"]);
    setup();

    expect(screen.getByTestId("llm-server-managed").textContent).toBe(
      "Set by your administrator.",
    );
    const radios = await modelRadios();
    fireEvent.click(radios[1]!);
    expect(mocks.setSettingValues).toHaveBeenCalledWith({
      current_llm_model: "modele-libre-4b",
      current_llm_reasoning_effort: "default",
    });
  });

  it("rien d'imposé : ni mention ni champ figé", async () => {
    setup();

    expect(screen.queryByTestId("llm-server-managed")).toBeNull();
    expect(addressForm().getAttribute("data-managed")).toBe("false");
    const radios = await modelRadios();
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false]);
  });
});
