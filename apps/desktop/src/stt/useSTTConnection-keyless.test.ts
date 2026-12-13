import { renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

// Issue 943 : serveur de transcription sans clé enregistrée (politique
// `stt:openai` à `api_key` vide, avant le dépôt de la clé). Seule la sonde de
// connexion part sans clé. Tant qu'elle n'a pas répondu, et si elle répond
// 401/403, aucune connexion au serveur : ni écoute, ni import, ni dictée. Un
// serveur sans authentification (200) reste prêt ; « Sur ce poste » ne dépend
// d'aucune clé.

const SERVER = "https://transcription.exemple.fr/v1";

const mocks = vi.hoisted(() => ({
  apiKey: "",
  onDevice: false,
  probe: {
    baseUrl: "https://transcription.exemple.fr/v1",
    lastProbe: undefined as unknown,
    probeSettled: false,
  },
}));

vi.mock("~/settings/queries", () => ({ useSettingsReady: () => true }));
vi.mock("~/settings/providers", () => ({
  useAiProvidersState: () => ({
    isReady: true,
    providers: {
      "stt:openai": { type: "stt", base_url: SERVER, api_key: mocks.apiKey },
    },
    pendingProviderIds: new Set<string>(),
  }),
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => ({
    current_stt_provider: "openai",
    current_stt_model: "whisper-large-v3",
    stt_on_device: mocks.onDevice,
  }),
}));
vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => mocks.probe,
}));
vi.mock("~/stt/on-device", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/stt/on-device")>()),
  useOnDeviceStatus: () => ({
    isLoading: false,
    data: mocks.onDevice
      ? {
          allowed: true,
          companion: true,
          models: { kind: "installed" },
        }
      : undefined,
  }),
}));

import { useSTTConnection } from "./useSTTConnection";

const REFUSED = { ok: false, reason: "unauthorized", status: 401 } as const;
const ANSWERED = {
  ok: true,
  latencyMs: 4,
  protocol: "openai",
  models: ["whisper-large-v3"],
  entries: [{ id: "whisper-large-v3" }],
} as const;

function probe(lastProbe: unknown, probeSettled = lastProbe !== undefined) {
  mocks.probe = { baseUrl: SERVER, lastProbe, probeSettled };
}

beforeEach(() => {
  mocks.apiKey = "";
  mocks.onDevice = false;
  probe(undefined);
});

it("waits for the keyless probe before any transcription", () => {
  const { result } = renderHook(() => useSTTConnection());
  expect(result.current.serverConn).toBeNull();
  expect(result.current.conn).toBeNull();
  expect(result.current.isReady).toBe(false);
  // Rien à conclure : ni toast « Fournisseur requis », ni refus d'écoute.
  expect(result.current.isLoading).toBe(true);
  expect(result.current.serverKeyMissing).toBe(false);
});

it("sends nothing when the keyless server refuses the probe", () => {
  for (const status of [401, 403]) {
    probe({ ...REFUSED, status });
    const { result, unmount } = renderHook(() => useSTTConnection());
    expect(result.current.serverConn).toBeNull();
    expect(result.current.conn).toBeNull();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.serverKeyMissing).toBe(true);
    unmount();
  }
});

it("keeps a server that answers without a key ready", () => {
  probe(ANSWERED);
  const { result } = renderHook(() => useSTTConnection());
  expect(result.current.serverConn).toMatchObject({
    baseUrl: `${SERVER}?provider=openai`,
    apiKey: "",
  });
  expect(result.current.isReady).toBe(true);
  expect(result.current.serverKeyMissing).toBe(false);
});

it("leaves a saved key alone, whatever the probe says", () => {
  mocks.apiKey = "cle-fictive";
  for (const answer of [undefined, REFUSED]) {
    probe(answer);
    const { result, unmount } = renderHook(() => useSTTConnection());
    expect(result.current.serverConn).toMatchObject({ apiKey: "cle-fictive" });
    unmount();
  }
});

it("keeps listening on this computer, which needs no key", () => {
  mocks.onDevice = true;
  for (const answer of [undefined, REFUSED]) {
    probe(answer);
    const { result, unmount } = renderHook(() => useSTTConnection());
    expect(result.current.conn).toMatchObject({
      baseUrl: "syntheo-speech://local",
    });
    expect(result.current.isReady).toBe(true);
    expect(result.current.isLoading).toBe(false);
    // Import et dictée passent par le serveur : toujours bloqués.
    expect(result.current.serverConn).toBeNull();
    unmount();
  }
});
