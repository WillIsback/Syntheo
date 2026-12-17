import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  config,
  getServerForModelMock,
  isModelDownloadedMock,
  pendingProviderIds,
  providersState,
  readiness,
  startServerForPathMock,
} = vi.hoisted(() => ({
  config: {
    current_stt_provider: "syntheo",
    current_stt_model: "cloud",
  },
  getServerForModelMock: vi.fn(),
  isModelDownloadedMock: vi.fn(),
  providersState: {} as Record<string, unknown>,
  pendingProviderIds: new Set<string>(),
  readiness: {
    provider: true,
    settings: true,
  },
  startServerForPathMock: vi.fn(),
}));

const storedProviders = () => ({
  "stt:syntheo": {
    type: "stt",
    base_url: "   ",
    api_key: "test-key",
  },
  "stt:nvidia": {
    type: "stt",
    base_url: "http://localhost:9000",
    api_key: "",
  },
  "stt:deepgram": {
    type: "stt",
    base_url: "https://api.deepgram.com/v1",
    api_key: "legacy-key",
  },
  "stt:openai": {
    type: "stt",
    base_url: "http://192.168.1.87:8000/v1",
    api_key: "",
  },
});

vi.mock("@syntheo/plugin-local-stt", () => ({
  commands: {
    getServerForModel: getServerForModelMock,
    isModelDownloaded: isModelDownloadedMock,
    startServerForPath: startServerForPathMock,
  },
}));

vi.mock("~/settings/providers", () => ({
  useAiProvidersState: () => ({
    isReady: readiness.provider,
    providers: providersState,
    pendingProviderIds,
  }),
}));

// Sonde sans clé (issue 943) : ces serveurs répondent sans clé.
vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => ({
    baseUrl: String(
      (
        providersState[`stt:${config.current_stt_provider}`] as
          | { base_url?: string }
          | undefined
      )?.base_url ?? "",
    ).trim(),
    lastProbe: { ok: true },
    probeSettled: true,
  }),
}));

vi.mock("~/settings/queries", () => ({
  useSettingsReady: () => readiness.settings,
}));

vi.mock("~/shared/config", () => ({
  useConfigValues: () => config,
}));

vi.mock("~/stt/capabilities", () => ({
  isSyntheoCloudSttModel: (provider: string, model: string) =>
    provider === "syntheo" && model === "cloud",
  isLocalFileSttModel: (provider: string, model: string) =>
    provider === "local_file" && model === "local-file",
  isOnDeviceSttModel: (provider: string, model: string) =>
    provider === "soniqo" && model === "soniqo-parakeet-streaming",
  isRealtimeLocalModel: (model: string) =>
    model === "soniqo-parakeet-streaming",
}));

import { useSTTConnection } from "./useSTTConnection";

describe("useSTTConnection", () => {
  beforeEach(() => {
    config.current_stt_provider = "syntheo";
    config.current_stt_model = "cloud";
    readiness.provider = true;
    readiness.settings = true;
    pendingProviderIds.clear();
    for (const key of Object.keys(providersState)) delete providersState[key];
    Object.assign(providersState, storedProviders());
    getServerForModelMock.mockReset();
    isModelDownloadedMock.mockReset();
    startServerForPathMock.mockReset();
  });

  it("stt_connection_without_session", () => {
    // Aucun module d'authentification simulé : la connexion à un endpoint
    // on-premise ne dépend d'aucune session.
    config.current_stt_provider = "nvidia";
    config.current_stt_model = "nemotron-3.5-asr-streaming-0.6b";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.conn).not.toBeNull();
    expect(result.current.isReady).toBe(true);
  });

  it("never connects to the hosted Syntheo STT (no account)", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.conn).toBeNull();
    expect(result.current.isReady).toBe(false);
    // Réglages chargés : l'absence de connexion est définitive (issue 515).
    expect(result.current.isLoading).toBe(false);
  });

  it("ignores_a_stored_provider_that_no_longer_exists", () => {
    config.current_stt_provider = "deepgram";
    config.current_stt_model = "nova-3";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.conn).toBeNull();
  });

  it("openai_connection_accepts_empty_key_and_marks_provider", () => {
    config.current_stt_provider = "openai";
    config.current_stt_model = "mistralai/Voxtral-Mini-4B-Realtime-2602";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.conn).toEqual({
      provider: "openai",
      model: "mistralai/Voxtral-Mini-4B-Realtime-2602",
      baseUrl: "http://192.168.1.87:8000/v1?provider=openai",
      apiKey: "",
    });
  });

  it("routes an unauthenticated NVIDIA NeMo-Speech.cpp endpoint to its native adapter", () => {
    config.current_stt_provider = "nvidia";
    config.current_stt_model = "nemotron-3.5-asr-streaming-0.6b";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const { result } = renderHook(() => useSTTConnection(), { wrapper });
    expect(result.current.conn).toEqual({
      provider: "nvidia",
      model: "nemotron-3.5-asr-streaming-0.6b",
      baseUrl: "http://localhost:9000/?provider=nvidia",
      apiKey: "",
    });
    expect(result.current.isReady).toBe(true);
  });

  // Issue 904 : la clé du serveur choisi n'est pas encore lue au coffre ;
  // aucune connexion sans clé, et l'absence de connexion n'est pas définitive.
  it("waits for the stored key of the chosen server", () => {
    pendingProviderIds.add("stt:nvidia");
    config.current_stt_provider = "nvidia";
    config.current_stt_model = "nemotron-3.5-asr-streaming-0.6b";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.serverConn).toBeNull();
    expect(result.current.conn).toBeNull();
    expect(result.current.isReady).toBe(false);
    expect(result.current.isLoading).toBe(true);
  });

  it("does_not_connect_without_a_stored_base_url", () => {
    // Aucune URL n'est livrée par défaut : sans ligne stt:nvidia enregistrée,
    // il n'y a rien à quoi se connecter.
    delete providersState["stt:nvidia"];
    config.current_stt_provider = "nvidia";
    config.current_stt_model = "nemotron-3.5-asr-streaming-0.6b";
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const { result } = renderHook(() => useSTTConnection(), { wrapper });

    expect(result.current.conn).toBeNull();
  });

  it("waits for stored settings and secure provider configuration", () => {
    config.current_stt_provider = "openai";
    config.current_stt_model = "whisper-large-v3";
    readiness.provider = false;
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const providerPending = renderHook(() => useSTTConnection(), { wrapper });

    expect(providerPending.result.current.isReady).toBe(false);
    expect(providerPending.result.current.isLoading).toBe(true);

    providerPending.unmount();
    readiness.provider = true;
    readiness.settings = false;
    const settingsPending = renderHook(() => useSTTConnection(), { wrapper });

    expect(settingsPending.result.current.isReady).toBe(false);
    expect(settingsPending.result.current.isLoading).toBe(true);
  });
});
