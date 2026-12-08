import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// QA 0.9.0-1 (issue 897) : « Modifier » de S1 + clé A vers S2 + clé B. La
// clé est écrite dans le coffre avant l'adresse en base ; la clé relue
// s'associait encore à l'ancienne adresse lue en direct, et un appel partait
// vers S1 avec la clé B. Une adresse et sa clé sont toujours lues ensemble.

type Row = { id: string; value_json: string };

const state = vi.hoisted(() => ({
  liveRows: [] as Row[],
  dbRows: [] as Row[],
  secret: null as string | null,
}));

vi.mock("@syntheo/plugin-store2", () => ({
  commands: {
    getSecret: vi.fn(async () => ({ status: "ok", data: state.secret })),
    setSecret: vi.fn(async () => ({ status: "ok", data: null })),
    deleteSecret: vi.fn(async () => ({ status: "ok", data: null })),
    repairKeychainAccess: vi.fn(async () => ({ status: "ok", data: null })),
  },
}));

vi.mock("~/db", () => ({
  executeTransaction: vi.fn(async () => [1]),
  liveQueryClient: { execute: vi.fn(async () => state.dbRows) },
  useLiveQuery: () => ({ data: state.liveRows, isLoading: false }),
}));

vi.mock("~/db/write-queue", () => ({
  enqueueDatabaseWrite: (_key: string, operation: () => Promise<unknown>) =>
    operation(),
}));

import { useAiProvidersState } from "./providers";

const row = (baseUrl: string): Row => ({
  id: "ai_provider:llm:custom",
  value_json: JSON.stringify({ type: "llm", base_url: baseUrl, api_key: "" }),
});

const S1 = "https://s1.invalid/v1";
const S2 = "https://s2.invalid/v1";
const KEYS_QUERY: QueryKey = ["ai-provider-api-keys", "llm"];

describe("provider address and key", () => {
  beforeEach(() => {
    state.liveRows = [row(S1)];
    state.dbRows = [row(S1)];
    state.secret = "key-A";
  });

  it("never pairs the old address with the new key", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const seen = new Set<string>();
    const { result, rerender } = renderHook(
      () => {
        const value = useAiProvidersState("llm");
        const custom = value.providers["llm:custom"];
        if (value.isReady && custom) {
          seen.add(`${custom.base_url} ${custom.api_key}`);
        }
        return value;
      },
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.providers["llm:custom"]?.api_key).toBe("key-A"),
    );

    // Écriture de l'assistant : coffre puis base ; la requête en direct
    // n'a pas encore vu la nouvelle adresse quand les clés sont relues.
    state.secret = "key-B";
    state.dbRows = [row(S2)];
    await act(() => queryClient.invalidateQueries({ queryKey: KEYS_QUERY }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    state.liveRows = [row(S2)];
    rerender();
    await waitFor(() =>
      expect(result.current.providers["llm:custom"]).toMatchObject({
        base_url: S2,
        api_key: "key-B",
      }),
    );

    expect([...seen].sort()).toEqual([`${S1} key-A`, `${S2} key-B`]);
  });

  it("never pairs the new address with the old key", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);
    const seen = new Set<string>();
    const { result, rerender } = renderHook(
      () => {
        const value = useAiProvidersState("llm");
        const custom = value.providers["llm:custom"];
        if (value.isReady && custom) {
          seen.add(`${custom.base_url} ${custom.api_key}`);
        }
        return value;
      },
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.providers["llm:custom"]?.api_key).toBe("key-A"),
    );

    // L'adresse en direct change avant la relecture des clés.
    state.secret = "key-B";
    state.dbRows = [row(S2)];
    state.liveRows = [row(S2)];
    rerender();
    await waitFor(() =>
      expect(result.current.providers["llm:custom"]).toMatchObject({
        base_url: S2,
        api_key: "key-B",
      }),
    );

    expect([...seen].sort()).toEqual([`${S1} key-A`, `${S2} key-B`]);
  });
});
