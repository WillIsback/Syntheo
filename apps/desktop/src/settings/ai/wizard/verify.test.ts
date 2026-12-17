import { expect, test, vi } from "vitest";

import { verifyServer, verifyWritingModel } from "./verify";

import type { ListedModel } from "~/settings/ai/shared/model-capabilities";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

const ok = (
  entries: ListedModel[],
  protocol: "openai" | "nvidia" | null = "openai",
) =>
  vi.fn(async () => ({
    ok: true as const,
    latencyMs: 5,
    protocol,
    models: entries.map((e) => e.id),
    entries,
  }));

const gateway: ListedModel[] = [
  { id: "nemotron-3.5-asr-streaming", capability: "transcription" },
  { id: "qwen4-35b-a3b" },
  { id: "mistral-small-3.2" },
];

test("synthèse : la phrase de test part sur le modèle qui rédige, pas sur la transcription", async () => {
  const writeTest = vi.fn(async () => ({ ok: true as const, text: "Prêt." }));
  expect(
    await verifyServer(
      { kind: "llm", baseUrl: "https://ia.example.org/v1", apiKey: "k" },
      { probe: ok(gateway), writeTest },
    ),
  ).toEqual({
    status: "llm_ready",
    model: "qwen4-35b-a3b",
    usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
    excluded: [
      { id: "nemotron-3.5-asr-streaming", reason: "declared_transcription" },
    ],
  });
  expect(writeTest).toHaveBeenCalledWith(
    {
      baseUrl: "https://ia.example.org/v1",
      apiKey: "k",
      model: "qwen4-35b-a3b",
    },
    expect.anything(),
  );
});

test("synthèse : garde le modèle déjà enregistré s'il rédige", async () => {
  const writeTest = vi.fn(async () => ({ ok: true as const, text: "Prêt." }));
  expect(
    await verifyServer(
      {
        kind: "llm",
        baseUrl: "u",
        apiKey: "",
        savedModel: "mistral-small-3.2",
      },
      { probe: ok(gateway), writeTest },
    ),
  ).toMatchObject({ status: "llm_ready", model: "mistral-small-3.2" });
});

test("clé refusée", async () => {
  const probe = vi.fn(async () => ({
    ok: false as const,
    reason: "unauthorized" as const,
    status: 401,
  }));
  expect(
    await verifyServer(
      { kind: "llm", baseUrl: "u", apiKey: "bad" },
      { probe, writeTest: vi.fn() },
    ),
  ).toEqual({
    status: "server_failed",
    failure: { ok: false, reason: "unauthorized", status: 401 },
  });
});

test("quota atteint pendant la phrase de test", async () => {
  const writeTest = vi.fn(async () => ({
    ok: false as const,
    reason: "rate_limited" as const,
  }));
  expect(
    await verifyServer(
      { kind: "llm", baseUrl: "u", apiKey: "k" },
      { probe: ok(gateway), writeTest },
    ),
  ).toMatchObject({
    status: "llm_write_failed",
    model: "qwen4-35b-a3b",
    reason: "rate_limited",
  });
});

test("aucun modèle qui rédige", async () => {
  expect(
    await verifyServer(
      { kind: "llm", baseUrl: "u", apiKey: "" },
      { probe: ok([{ id: "whisper-large-v3" }]), writeTest: vi.fn() },
    ),
  ).toEqual({
    status: "llm_no_model",
    excluded: [{ id: "whisper-large-v3", reason: "name_not_writing" }],
  });
});

test("transcription : protocole NVIDIA et modèle déclaré", async () => {
  expect(
    await verifyServer(
      { kind: "stt", baseUrl: "https://asr.example.org", apiKey: "" },
      {
        probe: ok(
          [
            {
              id: "nemotron-3.5-asr-streaming-0.6b.q8_0",
              capability: "transcription",
            },
          ],
          "nvidia",
        ),
        writeTest: vi.fn(),
      },
    ),
  ).toEqual({
    status: "stt_ready",
    protocol: "nvidia",
    model: "nemotron-3.5-asr-streaming-0.6b.q8_0",
  });
});

test("transcription : modèle par défaut du protocole sans liste", async () => {
  const outcome = await verifyServer(
    { kind: "stt", baseUrl: "u", apiKey: "" },
    { probe: ok([], "openai"), writeTest: vi.fn() },
  );
  expect(outcome).toMatchObject({ status: "stt_ready", protocol: "openai" });
});

test("transcription : protocole non reconnu", async () => {
  expect(
    await verifyServer(
      { kind: "stt", baseUrl: "u", apiKey: "k" },
      { probe: ok([], null), writeTest: vi.fn() },
    ),
  ).toEqual({ status: "stt_unknown_protocol" });
});

test("le signal est transmis à la sonde et à la phrase de test", async () => {
  const signal = new AbortController().signal;
  const probe = ok(gateway);
  const writeTest = vi.fn(async () => ({ ok: true as const, text: "Prêt." }));
  await verifyServer(
    { kind: "llm", baseUrl: "u", apiKey: "" },
    { probe, writeTest },
    signal,
  );
  expect(probe).toHaveBeenCalledWith(
    { type: "llm", baseUrl: "u", apiKey: "" },
    expect.objectContaining({ signal }),
  );
  expect(writeTest).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ signal }),
  );
});

test("relance la phrase de test sur un autre modèle", async () => {
  const writeTest = vi.fn(async () => ({
    ok: false as const,
    reason: "refused" as const,
  }));
  expect(
    await verifyWritingModel(
      {
        baseUrl: "u",
        apiKey: "",
        model: "mistral-small-3.2",
        usable: ["a"],
        excluded: [],
      },
      { probe: vi.fn(), writeTest },
    ),
  ).toEqual({
    status: "llm_write_failed",
    model: "mistral-small-3.2",
    reason: "refused",
    usable: ["a"],
    excluded: [],
  });
});

// Issue 916 : un modèle imposé par l'administration n'est jamais remplacé,
// même s'il est déclaré de transcription ou absent de la liste.
test("synthèse : la phrase de test part sur le modèle imposé", async () => {
  const writeTest = vi.fn(async () => ({ ok: true as const, text: "Prêt." }));
  const outcome = await verifyServer(
    {
      kind: "llm",
      baseUrl: "https://synthese.exemple.fr/v1",
      apiKey: "",
      savedModel: "nemotron-3.5-asr-streaming",
      imposedModel: "nemotron-3.5-asr-streaming",
    },
    { probe: ok(gateway.slice(0, 1)), writeTest },
  );
  expect(outcome).toMatchObject({
    status: "llm_ready",
    model: "nemotron-3.5-asr-streaming",
  });
  expect(writeTest).toHaveBeenCalledWith(
    expect.objectContaining({ model: "nemotron-3.5-asr-streaming" }),
    expect.anything(),
  );
});
