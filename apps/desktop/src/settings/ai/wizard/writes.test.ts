import { QueryClient } from "@tanstack/react-query";
import { beforeEach, expect, test, vi } from "vitest";

import { useServerWizard } from "./open";
import { applyWizardWrites, planWizardWrites } from "./writes";

const mocks = vi.hoisted(() => ({
  setAiProvider: vi.fn(async () => undefined),
  setSettingValues: vi.fn(async () => undefined),
  confirmCleartextUrl: vi.fn(async () => undefined),
}));

vi.mock("~/settings/providers", () => ({ setAiProvider: mocks.setAiProvider }));
vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
}));
vi.mock("~/settings/ai/shared/cleartext-confirmations", () => ({
  confirmCleartextUrl: mocks.confirmCleartextUrl,
}));

const none = new Set<string>();

beforeEach(() => vi.clearAllMocks());

test("synthèse", () => {
  expect(
    planWizardWrites(
      {
        kind: "llm",
        baseUrl: "https://ia.example.org/v1",
        apiKey: "k",
        model: "qwen4-35b-a3b",
      },
      none,
      {},
    ),
  ).toEqual({
    provider: {
      type: "llm",
      id: "custom",
      changes: { base_url: "https://ia.example.org/v1", api_key: "k" },
    },
    settings: {
      current_llm_provider: "custom",
      current_llm_model: "qwen4-35b-a3b",
      current_llm_reasoning_effort: "default",
    },
    cleartextUrl: null,
  });
});

test("synthèse : n'écrit jamais un réglage imposé", () => {
  const w = planWizardWrites(
    {
      kind: "llm",
      baseUrl: "https://ia.example.org/v1",
      apiKey: "k",
      model: "m",
    },
    new Set(["current_llm_model", "ai_provider:llm:custom"]),
    {},
  );
  expect(w.settings).toEqual({ current_llm_provider: "custom" });
  expect(w.provider.changes).toEqual({ api_key: "k" });
});

test("never writes a managed setting", () => {
  const w = planWizardWrites(
    {
      kind: "llm",
      baseUrl: "https://ia.example.org/v1",
      apiKey: "k",
      model: "m",
    },
    new Set([
      "current_llm_provider",
      "current_llm_model",
      "ai_provider:llm:custom",
    ]),
    {},
  );
  expect(w.settings).toEqual({});
  expect(w.provider.changes).not.toHaveProperty("base_url");
});

test("transcription : remplace « Sur ce poste » seulement sur oui", () => {
  const base = {
    kind: "stt",
    baseUrl: "https://asr.example.org",
    apiKey: "",
    protocol: "nvidia",
    model: "nemotron",
  } as const;
  expect(
    planWizardWrites({ ...base, replaceOnDevice: true }, none, {}).settings,
  ).toEqual({
    current_stt_provider: "nvidia",
    current_stt_model: "nemotron",
    stt_on_device: false,
  });
  expect(
    planWizardWrites({ ...base, replaceOnDevice: false }, none, {}).settings,
  ).toEqual({ current_stt_provider: "nvidia", current_stt_model: "nemotron" });
  expect(
    planWizardWrites({ ...base, replaceOnDevice: null }, none, {}).settings,
  ).not.toHaveProperty("stt_on_device");
});

test("transcription : protocole imposé", () => {
  const w = planWizardWrites(
    {
      kind: "stt",
      baseUrl: "https://asr.example.org",
      apiKey: "k",
      protocol: "nvidia",
      model: "n",
      replaceOnDevice: null,
    },
    new Set(["current_stt_provider"]),
    { sttProvider: "openai" },
  );
  expect(w.provider.id).toBe("openai");
  expect(w.settings).toEqual({ current_stt_model: "n" });
});

test("transcription : adresse imposée jamais réécrite", () => {
  const w = planWizardWrites(
    {
      kind: "stt",
      baseUrl: "https://asr.example.org",
      apiKey: "k",
      protocol: "openai",
      model: "w",
      replaceOnDevice: null,
    },
    new Set(["ai_provider:stt:openai"]),
    {},
  );
  expect(w.provider.changes).toEqual({ api_key: "k" });
});

test("adresse en clair gardée pour la confirmation", () => {
  expect(
    planWizardWrites(
      {
        kind: "llm",
        baseUrl: "http://192.168.1.20:8000/v1",
        apiKey: "",
        model: "m",
      },
      none,
      {},
    ).cleartextUrl,
  ).toBe("http://192.168.1.20:8000/v1");
});

test("applyWizardWrites écrit puis signale la révision", async () => {
  const qc = new QueryClient();
  const spy = vi.spyOn(qc, "invalidateQueries");
  const rev = useServerWizard.getState().revision.llm;
  await applyWizardWrites(
    planWizardWrites(
      {
        kind: "llm",
        baseUrl: "http://192.168.1.20:8000/v1",
        apiKey: "",
        model: "m",
      },
      none,
      {},
    ),
    qc,
  );
  expect(mocks.setAiProvider).toHaveBeenCalledWith("llm", "custom", {
    base_url: "http://192.168.1.20:8000/v1",
    api_key: "",
  });
  expect(mocks.setSettingValues).toHaveBeenCalledTimes(1);
  expect(mocks.confirmCleartextUrl).toHaveBeenCalledWith(
    "http://192.168.1.20:8000/v1",
  );
  expect(spy).toHaveBeenCalledWith({
    queryKey: ["ai-provider-api-keys", "llm"],
  });
  expect(spy).toHaveBeenCalledWith({
    queryKey: ["default-ai-selection", "llm"],
  });
  expect(useServerWizard.getState().revision.llm).toBe(rev + 1);
});

test("applyWizardWrites n'écrit pas de réglages vides", async () => {
  await applyWizardWrites(
    planWizardWrites(
      {
        kind: "llm",
        baseUrl: "https://ia.example.org/v1",
        apiKey: "k",
        model: "m",
      },
      new Set(["current_llm_provider", "current_llm_model"]),
      {},
    ),
    new QueryClient(),
  );
  expect(mocks.setAiProvider).toHaveBeenCalledTimes(1);
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
  expect(mocks.confirmCleartextUrl).not.toHaveBeenCalled();
});
