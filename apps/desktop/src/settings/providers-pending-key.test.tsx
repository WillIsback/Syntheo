import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 904 : au premier « Terminer » de l'assistant, la ligne du nouveau
// serveur arrive en direct avant la lecture de sa clé dans le coffre. La
// ligne seule (clé vide) servait de repli : la sonde (GET /v1/models) et la
// vérification du modèle (POST de chat) partaient sans en-tête Authorization.
// Tant que la clé d'un serveur n'est pas lue, rien ne part vers lui.

type Row = { id: string; value_json: string };
type SecretResult = { status: "ok"; data: string | null };

const state = vi.hoisted(() => ({
  liveRows: [] as Row[],
  // Base relue par la lecture des clés ; à défaut, la même que en direct.
  dbRows: null as Row[] | null,
  secrets: [] as Array<(result: SecretResult) => void>,
  probe: vi.fn(),
}));

vi.mock("@syntheo/plugin-store2", () => ({
  commands: {
    getSecret: vi.fn(
      () =>
        new Promise<SecretResult>((resolve) => {
          state.secrets.push(resolve);
        }),
    ),
    setSecret: vi.fn(async () => ({ status: "ok", data: null })),
    deleteSecret: vi.fn(async () => ({ status: "ok", data: null })),
    repairKeychainAccess: vi.fn(async () => ({ status: "ok", data: null })),
  },
}));

vi.mock("~/db", () => ({
  executeTransaction: vi.fn(async () => [1]),
  liveQueryClient: {
    execute: vi.fn(async () => state.dbRows ?? state.liveRows),
  },
  useLiveQuery: () => ({ data: state.liveRows, isLoading: false }),
}));

vi.mock("~/db/write-queue", () => ({
  enqueueDatabaseWrite: (_key: string, operation: () => Promise<unknown>) =>
    operation(),
}));

vi.mock("~/settings/ai/shared/connection-test", () => ({
  probeServer: state.probe,
}));

vi.mock("~/settings/queries", () => ({ useSettingsReady: () => true }));

vi.mock("~/settings/managed", () => ({
  useIntelligenceDisabled: () => ({ managed: false, blocked: false }),
  useIsManagedSetting: () => false,
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: () => undefined,
  useConfigValues: () => ({
    intelligence_disabled: false,
    current_llm_provider: "custom",
    current_llm_model: "modele-redaction",
    current_llm_reasoning_effort: "default",
  }),
}));

import { useLLMConnection } from "~/ai/hooks/useLLMConnection";
import { useServerConnection } from "~/settings/ai/shared/server-connection";
import { useAiProvidersState } from "~/settings/providers";

const SERVER = "https://redaction.invalid/v1";
const customRow: Row = {
  id: "ai_provider:llm:custom",
  value_json: JSON.stringify({ type: "llm", base_url: SERVER, api_key: "" }),
};

function renderWithClient<T>(hook: () => T) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const rendered = renderHook(hook, { wrapper });
  return { ...rendered, client };
}

// Premier rendu sans serveur (lecture terminée), puis la ligne du nouveau
// serveur arrive en direct ; sa clé reste à lire dans le coffre.
async function addServer<T>(rendered: {
  result: { current: { ready: boolean } & T };
  rerender: () => void;
}) {
  await waitFor(() => expect(rendered.result.current.ready).toBe(true));
  state.liveRows = [customRow];
  rendered.rerender();
  await waitFor(() => expect(state.secrets).toHaveLength(1));
}

function readKey(key: string | null) {
  state.secrets.shift()?.({ status: "ok", data: key });
}

describe("clé enregistrée pas encore lue (issue 904)", () => {
  beforeEach(() => {
    state.liveRows = [];
    state.dbRows = null;
    state.secrets = [];
    state.probe.mockReset();
    state.probe.mockResolvedValue({ ok: false, reason: "unreachable" });
  });

  afterEach(() => {
    state.secrets = [];
  });

  it("signale le serveur en attente de sa clé", async () => {
    const rendered = renderWithClient(() => {
      const value = useAiProvidersState("llm");
      return { ...value, ready: value.isReady };
    });
    await addServer(rendered);

    expect(rendered.result.current.pendingProviderIds.has("llm:custom")).toBe(
      true,
    );

    readKey("cle-b");
    await waitFor(() =>
      expect(rendered.result.current.pendingProviderIds.size).toBe(0),
    );
    expect(rendered.result.current.providers["llm:custom"]?.api_key).toBe(
      "cle-b",
    );
    rendered.unmount();
    rendered.client.clear();
  });

  it("ne sonde pas le serveur avant d'avoir lu sa clé", async () => {
    const rendered = renderWithClient(() => {
      const value = useServerConnection("llm");
      return { ...value, ready: true };
    });
    await addServer(rendered);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(state.probe).not.toHaveBeenCalled();
    expect(rendered.result.current.apiKey).toBe("");

    readKey("cle-b");
    await waitFor(() => expect(state.probe).toHaveBeenCalledTimes(1));
    expect(state.probe.mock.calls[0]?.[0]).toEqual({
      type: "llm",
      baseUrl: SERVER,
      apiKey: "cle-b",
    });
    rendered.unmount();
    rendered.client.clear();
  });

  it("sonde sans clé un serveur qui n'en a pas, une fois le coffre lu", async () => {
    const rendered = renderWithClient(() => {
      const value = useServerConnection("llm");
      return { ...value, ready: true };
    });
    await addServer(rendered);

    readKey(null);
    await waitFor(() => expect(state.probe).toHaveBeenCalledTimes(1));
    expect(state.probe.mock.calls[0]?.[0]).toEqual({
      type: "llm",
      baseUrl: SERVER,
      apiKey: "",
    });
    rendered.unmount();
    rendered.client.clear();
  });

  it("ne construit aucun modèle avant d'avoir lu la clé", async () => {
    const rendered = renderWithClient(() => {
      const value = useLLMConnection();
      return { ...value, ready: true };
    });
    await addServer(rendered);

    expect(rendered.result.current.conn).toBeNull();
    expect(rendered.result.current.status).toEqual({
      status: "pending",
      reason: "settings_loading",
    });

    readKey("cle-b");
    await waitFor(() =>
      expect(rendered.result.current.conn?.apiKey).toBe("cle-b"),
    );
    expect(rendered.result.current.conn?.baseUrl).toBe(SERVER);
    rendered.unmount();
    rendered.client.clear();
  });

  // « Réinitialiser ce serveur… » : la clé et la ligne sont effacées, mais
  // la ligne en direct montre encore le serveur oublié un instant. Sa
  // vérification ne repart pas sans clé vers lui.
  it("ne vérifie pas un serveur oublié que la ligne en direct montre encore", async () => {
    const rendered = renderWithClient(() => {
      const value = useLLMConnection();
      return { ...value, ready: true };
    });
    await addServer(rendered);
    readKey("cle-b");
    await waitFor(() =>
      expect(rendered.result.current.conn?.apiKey).toBe("cle-b"),
    );

    state.dbRows = [];
    await rendered.client.invalidateQueries({
      queryKey: ["ai-provider-api-keys", "llm"],
    });
    await waitFor(() => expect(rendered.result.current.conn).toBeNull());
    expect(rendered.result.current.status).toEqual({
      status: "pending",
      reason: "settings_loading",
    });
    rendered.unmount();
    rendered.client.clear();
  });
});
