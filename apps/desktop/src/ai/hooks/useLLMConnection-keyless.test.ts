import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

// Issue 939 : serveur de synthèse sans clé enregistrée (politique
// `llm:custom` à `api_key` vide, avant le dépôt de la clé). Seule la sonde
// de connexion (GET /v1/models) part sans clé. Tant qu'elle n'a pas répondu,
// et si elle répond 401/403, aucun modèle n'est construit : ni synthèse, ni
// chat, ni vérification. Un serveur sans authentification (200) reste prêt,
// et une clé enregistrée ne change rien.

const SERVER = "https://synthese.exemple.fr/v1";

const mocks = vi.hoisted(() => ({
  apiKey: "",
  probe: {
    baseUrl: "https://synthese.exemple.fr/v1",
    lastProbe: undefined as unknown,
    probeSettled: false,
  },
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("~/settings/managed", () => ({ useIsManagedSetting: () => false }));
vi.mock("~/settings/queries", () => ({ useSettingsReady: () => true }));
vi.mock("~/settings/providers", () => ({
  useAiProvider: () => ({
    provider: { type: "llm", base_url: SERVER, api_key: mocks.apiKey },
    keyPending: false,
  }),
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => ({
    intelligence_disabled: false,
    current_llm_provider: "custom",
    current_llm_model: "modele-synthese-8b",
    current_llm_reasoning_effort: "default",
  }),
}));
vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => mocks.probe,
}));

import { useLanguageModel, useLLMConnection } from "./useLLMConnection";

const REFUSED = { ok: false, reason: "unauthorized", status: 401 } as const;
const ANSWERED = {
  ok: true,
  latencyMs: 4,
  protocol: "openai",
  models: ["modele-synthese-8b"],
  entries: [{ id: "modele-synthese-8b" }],
} as const;

function probe(lastProbe: unknown, probeSettled = lastProbe !== undefined) {
  mocks.probe = { baseUrl: SERVER, lastProbe, probeSettled };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiKey = "";
  probe(undefined);
});

it("builds no model while the keyless probe has not answered", () => {
  const { result } = renderHook(() => useLLMConnection());
  expect(result.current.conn).toBeNull();
  expect(result.current.status).toEqual({
    status: "pending",
    reason: "settings_loading",
  });
});

it("asks for the key when the keyless server refuses the probe", () => {
  for (const status of [401, 403]) {
    probe({ ...REFUSED, status });
    const { result, unmount } = renderHook(() => ({
      connection: useLLMConnection(),
      model: useLanguageModel(),
    }));
    expect(result.current.connection.conn).toBeNull();
    expect(result.current.connection.status).toEqual({
      status: "error",
      reason: "missing_config",
      providerId: "custom",
      missing: ["api_key"],
    });
    // Aucun modèle : ni synthèse ni chat ne peuvent partir.
    expect(result.current.model).toBeNull();
    unmount();
  }
  expect(tauriFetch).not.toHaveBeenCalled();
});

it("keeps a keyless server that answers the probe ready", () => {
  probe(ANSWERED);
  const { result } = renderHook(() => useLLMConnection());
  expect(result.current.conn).toMatchObject({ baseUrl: SERVER, apiKey: "" });
  expect(result.current.status.status).toBe("success");
});

it("stays usable while a new probe runs after an answer", () => {
  // Une nouvelle sonde (« Tester la connexion ») garde la réponse
  // précédente : le modèle ne disparaît pas pendant une synthèse.
  probe(ANSWERED, true);
  const { result } = renderHook(() => useLanguageModel());
  expect(result.current).not.toBeNull();
});

it("does not hold the model on other probe failures", () => {
  probe({ ok: false, reason: "unreachable" });
  const { result } = renderHook(() => useLLMConnection());
  expect(result.current.conn).not.toBeNull();
  probe(undefined, true);
  const { result: errored } = renderHook(() => useLLMConnection());
  expect(errored.current.conn).not.toBeNull();
});

it("leaves a saved key alone, whatever the probe says", () => {
  mocks.apiKey = "sk-cle-fictive";
  for (const answer of [undefined, REFUSED]) {
    probe(answer);
    const { result, unmount } = renderHook(() => useLLMConnection());
    expect(result.current.conn).toMatchObject({ apiKey: "sk-cle-fictive" });
    unmount();
  }
});

it("ignores a probe of another address", () => {
  mocks.probe = {
    baseUrl: "https://autre.exemple.fr/v1",
    lastProbe: REFUSED,
    probeSettled: true,
  };
  const { result } = renderHook(() => useLLMConnection());
  expect(result.current.conn).not.toBeNull();
});
