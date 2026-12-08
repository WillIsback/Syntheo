import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LlmAdvanced } from "./advanced";
import { LlmServerCard } from "./server-card";

// Issue 885 : une passerelle qui annonce son modèle de transcription en
// premier. La carte retenait ce premier modèle, même avant de connaître ce
// que le serveur en dit. Le choix d'office ne part plus que de la liste
// chargée, et un modèle déclaré non rédacteur est remplacé.

const { BASE } = vi.hoisted(() => ({ BASE: "https://ia.example.org/v1" }));

const store = vi.hoisted(() => {
  let settings: Record<string, string> = {};
  const listeners = new Set<() => void>();
  return {
    get: () => settings,
    reset: (next: Record<string, string>) => {
      settings = next;
    },
    set: (patch: Record<string, string>) => {
      settings = { ...settings, ...patch };
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

const mocks = vi.hoisted(() => ({
  listCustomModels: vi.fn(),
  managed: new Set<string>(),
  probed: [] as Array<{ id: string; capability?: string }>,
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

vi.mock("~/shared/config", () => {
  const useSettings = () => useSyncExternalStore(store.subscribe, store.get);
  return {
    useConfigValue: (key: string) => useSettings()[key],
    useConfigValues: (keys: readonly string[]) => {
      const settings = useSettings();
      return Object.fromEntries(keys.map((key) => [key, settings[key]]));
    },
  };
});

vi.mock("~/settings/queries", () => ({
  updateSettingValue: async (
    key: string,
    update: (current: string | undefined) => string,
  ) => {
    const next = update(store.get()[key]);
    store.set({ [key]: next });
    return next;
  },
  setSettingValues: async (patch: Record<string, string>) => {
    store.set(patch);
  },
  useSettingsReady: () => true,
  useSetSettingValue: () => vi.fn(),
  useSetSettingValues: () => (patch: Record<string, string>) =>
    store.set(patch),
}));

vi.mock("~/settings/managed", () => ({
  useIsManagedSetting: (id: string) => mocks.managed.has(id),
  useManagedSettingIds: () => mocks.managed,
  useIntelligenceDisabled: () => ({ managed: false, blocked: false }),
}));

vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => ({
    state: {
      status: "connected",
      latencyMs: 5,
      protocol: "openai",
      models: mocks.probed.map((entry) => entry.id),
      entries: mocks.probed,
    },
    baseUrl: BASE,
    apiKey: "",
    disabled: false,
    test: vi.fn(),
  }),
}));

vi.mock("~/settings/ai/shared/server-address", () => ({
  ServerAddressForm: () => null,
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

const ENTRIES = [
  { id: "nemotron-3.5-asr-streaming", capability: "transcription" },
  { id: "qwen4-35b-a3b" },
];

function renderCard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <LlmServerCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  mocks.listCustomModels.mockReset();
  mocks.managed = new Set();
  mocks.probed = [
    { id: "nemotron-3.5-asr-streaming" },
    { id: "qwen4-35b-a3b" },
  ];
});

afterEach(() => {
  cleanup();
});

it("n'enregistre rien tant que la liste filtrée charge, puis retient le modèle qui rédige", async () => {
  let resolve!: (value: unknown) => void;
  mocks.listCustomModels.mockReturnValue(
    new Promise((next) => (resolve = next)),
  );
  store.reset({});
  renderCard();
  await act(async () => {});
  expect(store.get().current_llm_model).toBeUndefined();
  resolve({
    models: ["nemotron-3.5-asr-streaming", "qwen4-35b-a3b"],
    ignored: [],
    metadata: {},
    entries: ENTRIES,
  });
  await waitFor(() =>
    expect(store.get()).toMatchObject({
      current_llm_provider: "custom",
      current_llm_model: "qwen4-35b-a3b",
    }),
  );
});

it("corrige un modèle enregistré que le serveur déclare de transcription", async () => {
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: ENTRIES,
  });
  store.reset({
    current_llm_provider: "custom",
    current_llm_model: "nemotron-3.5-asr-streaming",
  });
  renderCard();
  await waitFor(() =>
    expect(store.get().current_llm_model).toBe("qwen4-35b-a3b"),
  );
});

it("garde un nom écarté par le seul filtre de nom", async () => {
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: [{ id: "nemotron-3.5-asr-streaming" }, { id: "qwen4-35b-a3b" }],
  });
  store.reset({
    current_llm_provider: "custom",
    current_llm_model: "nemotron-3.5-asr-streaming",
  });
  renderCard();
  await act(async () => {});
  await act(async () => {});
  expect(store.get().current_llm_model).toBe("nemotron-3.5-asr-streaming");
});

it("compte les modèles qui rédigent dans la pastille", async () => {
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: ENTRIES,
  });
  store.reset({
    current_llm_provider: "custom",
    current_llm_model: "qwen4-35b-a3b",
  });
  renderCard();
  expect(await screen.findByText("Connected · 1 model available")).toBeTruthy();
});

it("n'écrit jamais un modèle imposé par l'administration", async () => {
  mocks.managed = new Set(["current_llm_model"]);
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: ENTRIES,
  });
  store.reset({
    current_llm_provider: "custom",
    current_llm_model: "nemotron-3.5-asr-streaming",
  });
  renderCard();
  await screen.findByText("Connected · 1 model available");
  await act(async () => {});
  expect(store.get().current_llm_model).toBe("nemotron-3.5-asr-streaming");
});

it("falls back to the probed entries, classified, when listing fails", async () => {
  mocks.probed = ENTRIES;
  // listCustomModels rend DEFAULT_RESULT quand la liste échoue (délai,
  // forme de réponse refusée).
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: [],
  });
  store.reset({});
  renderCard();
  await waitFor(() =>
    expect(store.get()).toMatchObject({
      current_llm_provider: "custom",
      current_llm_model: "qwen4-35b-a3b",
    }),
  );
  expect(await screen.findByText("Connected · 1 model available")).toBeTruthy();
});

it("« Avancé » montre toute la liste annoncée, modèles écartés compris", async () => {
  mocks.listCustomModels.mockResolvedValue({
    models: [],
    ignored: [],
    metadata: {},
    entries: [...ENTRIES, { id: "bge-m3", type: "embedding" }],
  });
  store.reset({
    current_llm_provider: "custom",
    current_llm_model: "qwen4-35b-a3b",
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <LlmAdvanced />
    </QueryClientProvider>,
  );
  // Liste chargée : toutes les entrées, dans l'ordre du serveur.
  expect(await screen.findByRole("radio", { name: /bge-m3/ })).toBeTruthy();
  expect(
    screen.getByRole("radio", { name: /nemotron-3.5-asr-streaming/ }),
  ).toBeTruthy();
  expect(screen.getByText("All models announced by the server")).toBeTruthy();
});
