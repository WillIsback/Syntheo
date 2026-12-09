import { expect, test, vi } from "vitest";

import {
  probeWritingModel,
  WRITING_PROBE_MAX_TOKENS,
  WRITING_PROBE_PROMPT,
} from "./writing-probe";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

const target = {
  baseUrl: "https://ia.example.org/v1/",
  apiKey: "secret",
  model: "qwen4-35b-a3b",
};
const reply = (status: number, body: unknown) =>
  vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(typeof body === "string" ? body : JSON.stringify(body), {
        status,
      }),
  );

test("envoie une vraie génération de 256 jetons au bon modèle", async () => {
  const fetcher = reply(200, {
    choices: [{ message: { content: "Oui, je suis prêt." } }],
  });
  expect(await probeWritingModel(target, { fetcher })).toEqual({
    ok: true,
    text: "Oui, je suis prêt.",
  });
  const [url, init] = fetcher.mock.calls[0]!;
  expect(url).toBe("https://ia.example.org/v1/chat/completions");
  expect(JSON.parse(init.body as string)).toEqual({
    model: "qwen4-35b-a3b",
    max_tokens: 256,
    stream: false,
    messages: [{ role: "user", content: WRITING_PROBE_PROMPT }],
  });
  expect(WRITING_PROBE_MAX_TOKENS).toBe(256);
  expect(new Headers(init.headers).get("Authorization")).toBe("Bearer secret");
});

test("sans clé, aucun en-tête Authorization", async () => {
  const fetcher = reply(200, { choices: [{ message: { content: "Oui." } }] });
  await probeWritingModel({ ...target, apiKey: " " }, { fetcher });
  const [, init] = fetcher.mock.calls[0]!;
  expect(new Headers(init.headers).has("Authorization")).toBe(false);
});

test("accepte un modèle qui raisonne et n'a rempli que reasoning_content", async () => {
  expect(
    await probeWritingModel(target, {
      fetcher: reply(200, {
        choices: [
          { message: { content: "", reasoning_content: "Je réfléchis…" } },
        ],
      }),
    }),
  ).toEqual({ ok: true, text: "Je réfléchis…" });
});

test.each([
  [401, "", "unauthorized"],
  [403, "", "unauthorized"],
  [429, "", "rate_limited"],
  [503, "", "unavailable"],
  [502, "", "unavailable"],
  [500, "boom", "unavailable"],
  [500, "This model does not support chat completions", "refused"],
  [400, "The model does not support Chat Completions API", "refused"],
  [404, "", "refused"],
  [408, "", "timeout"],
])("HTTP %i %s → %s", async (status, body, reason) => {
  expect(
    await probeWritingModel(target, { fetcher: reply(status, body) }),
  ).toEqual({ ok: false, reason });
});

test("2xx sans texte → no_text", async () => {
  expect(
    await probeWritingModel(target, {
      fetcher: reply(200, { choices: [{ message: { content: "  " } }] }),
    }),
  ).toEqual({ ok: false, reason: "no_text" });
  expect(
    await probeWritingModel(target, { fetcher: reply(200, "pas du json") }),
  ).toEqual({ ok: false, reason: "no_text" });
});

test("délai dépassé → timeout ; erreur réseau → unreachable", async () => {
  const never = vi.fn(
    (_u: string, init: RequestInit) =>
      new Promise<Response>((_, rej) =>
        init.signal?.addEventListener("abort", () =>
          rej(new DOMException("aborted", "AbortError")),
        ),
      ),
  );
  expect(
    await probeWritingModel(target, { fetcher: never, timeoutMs: 10 }),
  ).toEqual({ ok: false, reason: "timeout" });
  expect(
    await probeWritingModel(target, {
      fetcher: vi.fn(async () => {
        throw new TypeError("network");
      }),
    }),
  ).toEqual({ ok: false, reason: "unreachable" });
});

test("abandon par l'appelant → unreachable, pas timeout", async () => {
  const controller = new AbortController();
  const never = vi.fn(
    (_u: string, init: RequestInit) =>
      new Promise<Response>((_, rej) =>
        init.signal?.addEventListener("abort", () =>
          rej(new DOMException("aborted", "AbortError")),
        ),
      ),
  );
  const pending = probeWritingModel(target, {
    fetcher: never,
    signal: controller.signal,
    timeoutMs: 60_000,
  });
  controller.abort();
  expect(await pending).toEqual({ ok: false, reason: "unreachable" });
});
