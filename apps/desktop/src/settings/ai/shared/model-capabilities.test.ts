import { describe, expect, it } from "vitest";

import {
  classifyModels,
  isDeclaredNotWriting,
  modelSupportsImageInput,
  toListedModel,
} from "./model-capabilities";

describe("modelSupportsImageInput", () => {
  it("allows known multimodal served models", () => {
    expect(modelSupportsImageInput("custom", "Qwen2.5-VL-7B-Instruct")).toBe(
      true,
    );
    expect(modelSupportsImageInput("custom", "gemma-3-27b-it")).toBe(true);
  });

  it("blocks known text-only or non-chat models", () => {
    expect(modelSupportsImageInput("openai", "gpt-3.5-turbo")).toBe(false);
    expect(
      modelSupportsImageInput("syntheo", "~deepseek/deepseek-pro-latest"),
    ).toBe(false);
    expect(modelSupportsImageInput("openai", "gpt-4")).toBe(false);
    expect(modelSupportsImageInput("anthropic", "claude-2.1")).toBe(false);
    expect(modelSupportsImageInput("anthropic", "custom-text-model")).toBe(
      false,
    );
    expect(modelSupportsImageInput("openai", "text-embedding-3-large")).toBe(
      false,
    );
  });

  it("requires a vision-like model name for unknown local providers", () => {
    expect(modelSupportsImageInput("ollama", "llava:latest")).toBe(true);
    expect(modelSupportsImageInput("custom", "llama-3.1-8b")).toBe(false);
  });
});

describe("toListedModel", () => {
  it("garde type, capability et owned_by", () => {
    expect(
      toListedModel({
        id: "nemotron-3.5-asr-streaming",
        capability: "transcription",
        owned_by: "gateway",
      }),
    ).toEqual({
      id: "nemotron-3.5-asr-streaming",
      capability: "transcription",
      ownedBy: "gateway",
    });
  });

  it("prend task quand type manque", () => {
    expect(
      toListedModel({ id: "w", task: "automatic-speech-recognition" }),
    ).toEqual({ id: "w", type: "automatic-speech-recognition" });
  });

  it("ignore les champs qui ne sont pas des chaînes", () => {
    expect(toListedModel({ id: "q", type: 3, capability: null })).toEqual({
      id: "q",
    });
  });

  it("rejette une entrée sans id", () => {
    expect(toListedModel({ type: "llm" })).toBeNull();
    expect(toListedModel("x")).toBeNull();
  });
});

describe("classifyModels", () => {
  it("synthèse : la passerelle qui annonce la transcription en premier", () => {
    expect(
      classifyModels(
        [
          { id: "nemotron-3.5-asr-streaming", capability: "transcription" },
          { id: "qwen4-35b-a3b" },
          { id: "mistral-small-3.2" },
          { id: "bge-m3", type: "embedding" },
        ],
        "llm",
      ),
    ).toEqual({
      usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
      excluded: [
        { id: "nemotron-3.5-asr-streaming", reason: "declared_transcription" },
        { id: "bge-m3", reason: "declared_not_writing" },
      ],
    });
  });

  it("synthèse : sans métadonnées, le nom écarte en mots bornés", () => {
    expect(
      classifyModels(
        [
          { id: "nemotron-3.5-asr-streaming" },
          { id: "whisper-large-v3" },
          { id: "text-embedding-3-small" },
          { id: "llama-guard-4" },
          { id: "deepseek-ocr" },
          { id: "bge-reranker-v2-m3" },
          { id: "gpt-4o-mini-tts" },
          { id: "qwen4-35b-a3b" },
          { id: "fasrlab-chat" },
          { id: "guardian-7b" },
        ],
        "llm",
      ).usable,
    ).toEqual(["qwen4-35b-a3b", "fasrlab-chat", "guardian-7b"]);
  });

  it("synthèse : type automatic-speech-recognition déclaré", () => {
    expect(
      classifyModels([{ id: "x", type: "automatic-speech-recognition" }], "llm")
        .excluded,
    ).toEqual([{ id: "x", reason: "declared_transcription" }]);
  });

  it("synthèse : une rédaction déclarée gagne sur le nom", () => {
    expect(
      classifyModels([{ id: "qwen-ocr-chat", type: "vlm" }], "llm").usable,
    ).toEqual(["qwen-ocr-chat"]);
  });

  it("synthèse : une valeur inconnue laisse décider le nom", () => {
    expect(
      classifyModels([{ id: "qwen4-35b-a3b", type: "custom-thing" }], "llm")
        .usable,
    ).toEqual(["qwen4-35b-a3b"]);
  });

  it("transcription : ne garde que le modèle déclaré transcription", () => {
    expect(
      classifyModels(
        [
          { id: "diar", capability: "diarization" },
          {
            id: "nemotron-3.5-asr-streaming-0.6b.q8_0",
            capability: "transcription",
          },
          { id: "qwen4-35b-a3b" },
        ],
        "stt",
      ),
    ).toEqual({
      usable: ["nemotron-3.5-asr-streaming-0.6b.q8_0"],
      excluded: [
        { id: "diar", reason: "declared_not_writing" },
        { id: "qwen4-35b-a3b", reason: "declared_not_writing" },
      ],
    });
  });

  it("transcription : sans déclaration, tout reste dans l'ordre du serveur", () => {
    expect(
      classifyModels([{ id: "whisper-large-v3" }, { id: "b" }], "stt"),
    ).toEqual({ usable: ["whisper-large-v3", "b"], excluded: [] });
  });

  it("isDeclaredNotWriting", () => {
    expect(isDeclaredNotWriting("declared_transcription")).toBe(true);
    expect(isDeclaredNotWriting("declared_not_writing")).toBe(true);
    expect(isDeclaredNotWriting("name_not_writing")).toBe(false);
  });
});
