import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { renderHook } from "@testing-library/react";
import { generateText, Output, streamText } from "ai";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

import { useLanguageModel, useLLMConnection } from "./useLLMConnection";

const mocks = vi.hoisted(() => ({ provider: "custom" as string }));
const managed = vi.hoisted(() => ({
  ready: true,
  disabled: false,
  policy: false,
}));
vi.mock("~/settings/managed", () => ({
  useIsManagedSetting: (id: string) =>
    id === "intelligence_disabled" && managed.policy,
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("~/settings/queries", () => ({
  useSettingsReady: () => managed.ready,
}));
vi.mock("~/settings/providers", () => ({
  useAiProvider: () => ({
    provider: {
      type: "llm",
      base_url: "http://127.0.0.1:8000/v1",
      api_key: "local-key",
    },
    keyPending: false,
  }),
}));
// Clé enregistrée : la sonde sans clé (issue 939) ne compte pas ici.
vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => ({
    baseUrl: "http://127.0.0.1:8000/v1",
    lastProbe: undefined,
    probeSettled: false,
  }),
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => ({
    intelligence_disabled: managed.disabled,
    current_llm_provider: mocks.provider,
    current_llm_model: "mtplx",
    current_llm_reasoning_effort: "default",
  }),
}));

afterEach(() => {
  mocks.provider = "custom";
});

it.each([false, true])(
  "generates through Custom with an origin-restricted local server (stream: %s)",
  async (stream) => {
    vi.mocked(tauriFetch).mockImplementation(async (input, init) => {
      const headers = new Headers(init?.headers);
      if (headers.get("Origin") !== "")
        return new Response(null, { status: 403 });
      if (headers.get("Authorization") !== "Bearer local-key")
        return new Response(null, { status: 401 });
      expect(String(input)).toBe("http://127.0.0.1:8000/v1/chat/completions");
      const body = JSON.parse(String(init?.body));
      expect(body.model).toBe("mtplx");
      if (body.stream) {
        const chunk = {
          id: "local-completion",
          model: "mtplx",
          created: 0,
          choices: [
            {
              index: 0,
              delta: { content: "Local summary" },
              finish_reason: "stop",
            },
          ],
        };
        return new Response(
          `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return Response.json({
        id: "local-completion",
        model: "mtplx",
        created: 0,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: "Local summary" },
            finish_reason: "stop",
          },
        ],
      });
    });

    const { result, unmount } = renderHook(() => useLanguageModel());
    expect(result.current).not.toBeNull();
    const options = {
      model: result.current!,
      prompt: "Summarize the meeting",
      maxRetries: 0,
    };
    const completion = stream
      ? streamText(options)
      : await generateText(options);
    expect(await completion.text).toBe("Local summary");
    unmount();
  },
);

// Issue 530 : vLLM (et les serveurs compatibles courants) contraignent la
// réponse au schéma JSON ; sans `supportsStructuredOutputs`, le SDK n'envoyait
// que `json_object` et prévenait que le schéma était ignoré.
it("sends the JSON schema of a structured output to the server", async () => {
  let responseFormat: unknown;
  vi.mocked(tauriFetch).mockImplementation(async (_input, init) => {
    responseFormat = JSON.parse(String(init?.body)).response_format;
    return Response.json({
      id: "local-completion",
      model: "mtplx",
      created: 0,
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: '{"title":"Budget"}' },
          finish_reason: "stop",
        },
      ],
    });
  });

  const { result, unmount } = renderHook(() => useLanguageModel());
  const completion = await generateText({
    model: result.current!,
    prompt: "Title the meeting",
    output: Output.object({ schema: z.object({ title: z.string() }) }),
    maxRetries: 0,
  });

  expect(completion.output).toEqual({ title: "Budget" });
  expect(responseFormat).toMatchObject({
    type: "json_schema",
    json_schema: { schema: { type: "object" } },
  });
  expect(completion.warnings ?? []).toEqual([]);
  unmount();
});

it.each([
  { ready: true, disabled: true, policy: false },
  // Issue 707 : politique en vigueur (managed_app_settings) sans copie dans
  // app_settings.
  { ready: true, disabled: false, policy: true },
  { ready: false, disabled: false, policy: false },
])(
  "constructs no model before settings load or while intelligence is managed off (%j)",
  (state) => {
    managed.ready = state.ready;
    managed.disabled = state.disabled;
    managed.policy = state.policy;
    vi.mocked(tauriFetch).mockClear();
    try {
      const { result, unmount } = renderHook(() => useLanguageModel());
      expect(result.current).toBeNull();
      expect(tauriFetch).not.toHaveBeenCalled();
      unmount();
    } finally {
      managed.ready = true;
      managed.disabled = false;
      managed.policy = false;
    }
  },
);

it("llm_connection_without_session", () => {
  // Aucun module d'authentification simulé : le provider custom (endpoint
  // OpenAI-compatible on-premise) donne un modèle utilisable sans session.
  const { result, unmount } = renderHook(() => useLLMConnection());
  expect(result.current.conn).toMatchObject({
    providerId: "custom",
    baseUrl: "http://127.0.0.1:8000/v1",
    apiKey: "local-key",
  });
  expect(result.current.status).toMatchObject({
    status: "success",
    isHosted: false,
  });
  unmount();
});
