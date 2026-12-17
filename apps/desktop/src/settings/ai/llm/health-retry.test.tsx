import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { APICallError } from "ai";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useConnectionHealth } from "./health";

// Issue 957 : la sonde de santé du modèle (Paramètres › Intelligence) se
// relance à chaque changement du modèle, niveau de réflexion compris. Sur
// un 400, elle repartait 5 fois : 6 requêtes identiques, refusées pareil.

const mocks = vi.hoisted(() => ({
  generateText: vi.fn(),
  model: { modelId: "faux-modele" },
}));

vi.mock("ai", async (original) => ({
  ...(await original<typeof import("ai")>()),
  generateText: mocks.generateText,
}));
vi.mock("~/ai/hooks", () => ({
  useLanguageModel: () => mocks.model,
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const apiError = (statusCode: number) =>
  new APICallError({
    message: statusCode === 400 ? "Bad Request" : "Bad Gateway",
    url: "http://127.0.0.1:8080/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
  });

afterEach(() => {
  mocks.generateText.mockReset();
});

describe("useConnectionHealth : relances", () => {
  it("ne relance pas une sonde refusée par le serveur (4xx)", async () => {
    mocks.generateText.mockRejectedValue(apiError(400));
    const { result } = renderHook(() => useConnectionHealth(), { wrapper });

    await waitFor(() => expect(result.current.status).toBe("error"), {
      timeout: 3000,
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(mocks.generateText).toHaveBeenCalledTimes(1);
  });

  it("relance encore une panne passagère (5xx)", async () => {
    mocks.generateText
      .mockRejectedValueOnce(apiError(502))
      .mockResolvedValue({ text: "hello" });
    const { result } = renderHook(() => useConnectionHealth(), { wrapper });

    await waitFor(() => expect(result.current.status).toBe("success"), {
      timeout: 3000,
    });
    expect(mocks.generateText).toHaveBeenCalledTimes(2);
  });
});
