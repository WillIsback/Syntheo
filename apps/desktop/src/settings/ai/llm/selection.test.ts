import { describe, expect, test } from "vitest";

import { chooseWritingModel } from "./selection";

const gateway = {
  usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
  excluded: [
    {
      id: "nemotron-3.5-asr-streaming",
      reason: "declared_transcription" as const,
    },
  ],
};

describe("chooseWritingModel", () => {
  test("sans modèle enregistré : le premier qui rédige, jamais la transcription", () => {
    expect(chooseWritingModel(undefined, gateway)).toEqual({
      model: "qwen4-35b-a3b",
      replaceSaved: false,
    });
  });

  test("modèles connus en tête", () => {
    expect(
      chooseWritingModel(undefined, {
        usable: ["qwen4-35b-a3b", "mistral-small-4"],
        excluded: [],
      }),
    ).toEqual({ model: "mistral-small-4", replaceSaved: false });
  });

  test("corrige un modèle enregistré que le serveur déclare non rédacteur (0.8.4)", () => {
    expect(chooseWritingModel("nemotron-3.5-asr-streaming", gateway)).toEqual({
      model: "qwen4-35b-a3b",
      replaceSaved: true,
    });
  });

  test("garde un nom écarté par le seul filtre de nom", () => {
    expect(
      chooseWritingModel("nemotron-3.5-asr-streaming", {
        usable: ["qwen4-35b-a3b"],
        excluded: [
          { id: "nemotron-3.5-asr-streaming", reason: "name_not_writing" },
        ],
      }),
    ).toEqual({ model: "nemotron-3.5-asr-streaming", replaceSaved: false });
  });

  test("garde un nom forcé absent de la liste", () => {
    expect(chooseWritingModel("mon-modele", gateway)).toEqual({
      model: "mon-modele",
      replaceSaved: false,
    });
  });

  test("aucun modèle qui rédige", () => {
    expect(chooseWritingModel(undefined, { usable: [], excluded: [] })).toEqual(
      { model: "", replaceSaved: false },
    );
  });

  test("replaces a saved model the server declares as transcription", () => {
    expect(
      chooseWritingModel("whisper-large-v3", {
        usable: ["qwen4-35b-a3b"],
        excluded: [
          { id: "whisper-large-v3", reason: "declared_transcription" },
        ],
      }),
    ).toEqual({ model: "qwen4-35b-a3b", replaceSaved: true });
  });

  test("keeps a saved model excluded only by its name", () => {
    expect(
      chooseWritingModel("llama-guard-4", {
        usable: ["qwen4-35b-a3b"],
        excluded: [{ id: "llama-guard-4", reason: "name_not_writing" }],
      }),
    ).toEqual({ model: "llama-guard-4", replaceSaved: false });
  });

  test("declared non-writing saved model with nothing usable: empty, not replaced", () => {
    expect(
      chooseWritingModel("bge-m3", {
        usable: [],
        excluded: [{ id: "bge-m3", reason: "declared_not_writing" }],
      }),
    ).toEqual({ model: "", replaceSaved: false });
  });
});
