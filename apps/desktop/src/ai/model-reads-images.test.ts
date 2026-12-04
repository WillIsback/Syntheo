import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  currentModelReadsImages,
  modelReadsImages,
} from "./model-reads-images";

const mocks = vi.hoisted(() => ({
  getStoredSettingValues: vi.fn(),
  getStoredAiProvider: vi.fn(),
}));

vi.mock("~/settings/queries", () => ({
  getStoredSettingValues: mocks.getStoredSettingValues,
}));

vi.mock("~/settings/providers", () => ({
  getStoredAiProvider: mocks.getStoredAiProvider,
}));

const BASE = "http://serveur.example:8080/v1";

function settings(choice: "yes" | "no" | undefined, model = "modele-texte") {
  return {
    current_llm_provider: "local",
    current_llm_model: model,
    llm_image_input: choice
      ? JSON.stringify({ [`${BASE}|${model}`]: { choice } })
      : undefined,
  };
}

beforeEach(() => {
  mocks.getStoredSettingValues.mockReset();
  mocks.getStoredAiProvider.mockReset();
  mocks.getStoredAiProvider.mockResolvedValue({ base_url: BASE });
});

describe("modelReadsImages", () => {
  it("suit le réglage forcé du serveur et du modèle", async () => {
    expect(await modelReadsImages(settings("yes"))).toBe(true);
    expect(await modelReadsImages(settings("no", "gpt-4o"))).toBe(false);
  });

  it("rend false sans fournisseur ou sans modèle", async () => {
    expect(await modelReadsImages({ current_llm_model: "gpt-4o" })).toBe(false);
    expect(await modelReadsImages({ current_llm_provider: "local" })).toBe(
      false,
    );
  });
});

describe("currentModelReadsImages", () => {
  it("lit les réglages enregistrés", async () => {
    mocks.getStoredSettingValues.mockResolvedValue({
      values: settings("yes"),
      hasValues: new Set(),
    });
    expect(await currentModelReadsImages()).toEqual({
      status: "ok",
      reads: true,
    });

    // Modèle qui lit les images d'après son nom : seul le « Non » enregistré
    // peut donner false.
    mocks.getStoredSettingValues.mockResolvedValue({
      values: settings("no", "gpt-4o"),
      hasValues: new Set(),
    });
    expect(await currentModelReadsImages()).toEqual({
      status: "ok",
      reads: false,
    });
  });

  it("distingue une lecture des réglages impossible d'un « non », sans exception", async () => {
    const error = new Error("database is locked");
    mocks.getStoredSettingValues.mockRejectedValue(error);
    expect(await currentModelReadsImages()).toEqual({
      status: "error",
      error,
    });
  });
});
