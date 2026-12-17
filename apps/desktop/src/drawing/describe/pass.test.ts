import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { APICallError, type LanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import type { SketchScene } from "../sketch/scene";
import { cleanUpSketch, SKETCH_CLEANUP_TIMEOUT_MS } from "./pass";

import { resetReasoningEffortRejections } from "~/ai/reasoning-effort";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function scripted(replies: (string | Error)[]) {
  const calls: LanguageModelV3CallOptions[] = [];
  let turn = 0;
  const model = new MockLanguageModelV3({
    doGenerate: (options) => {
      calls.push(options);
      const reply = replies[Math.min(turn++, replies.length - 1)]!;
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({
        content: [{ type: "text", text: reply }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      });
    },
  });
  return { model, calls };
}

const scene: SketchScene = {
  version: 1,
  width: 680,
  height: 300,
  elements: [
    { id: "a", type: "rect", ink: "green", x: 0, y: 0, w: 100, h: 50 },
    {
      id: "t",
      type: "text",
      ink: "green",
      x: 10,
      y: 10,
      text: "Postes",
      in: "a",
    },
  ],
};

const valid = JSON.stringify({
  type: "flux",
  details: [{ id: "postes", sub: "deux postes" }],
});
const unreadable = "Voici le schéma : des postes.";

function run(model: LanguageModel, s: SketchScene = scene) {
  return cleanUpSketch({
    model,
    providerId: "local",
    scene: s,
    note: "Pilote en mars.",
    transcript: "On garde deux postes.",
  });
}

describe("passe « mise au propre » (§ 4.2 et § 12)", () => {
  it("complète le squelette avec la réponse, en raisonnement bas", async () => {
    const { model, calls } = scripted([valid]);
    const diagram = await run(model);
    expect(diagram?.nodes).toEqual([
      { id: "postes", label: "Postes", sub: "deux postes", source: "croquis" },
    ]);
    expect(calls[0]?.providerOptions).toEqual({
      local: { reasoningEffort: "low" },
    });
    const prompt = JSON.stringify(calls[0]?.prompt);
    expect(prompt).toContain('\\"label\\": \\"Postes\\"');
    // Note et transcription avant le squelette : préfixe commun en cache.
    expect(prompt.indexOf("On garde deux postes.")).toBeLessThan(
      prompt.indexOf("Sketch skeleton:"),
    );
  });

  it("joint le PNG du croquis quand l'appelant le fournit, sinon rien", async () => {
    const withImage = scripted([valid]);
    await cleanUpSketch({
      model: withImage.model,
      providerId: "local",
      scene,
      note: "",
      transcript: "",
      image: { base64: "iVBORw0KGgo=", mimeType: "image/png" },
    });
    const parts = withImage.calls[0]?.prompt.find((m) => m.role === "user")
      ?.content as { type: string; mediaType?: string }[];
    expect(parts.map((p) => p.type)).toEqual(["text", "file"]);
    expect(parts[1]?.mediaType).toBe("image/png");

    const textOnly = scripted([valid]);
    await run(textOnly.model);
    expect(JSON.stringify(textOnly.calls[0]?.prompt)).not.toContain(
      '"type":"file"',
    );
  });

  it("refait une demande quand la réponse n'est pas lisible", async () => {
    const { model, calls } = scripted([unreadable, unreadable, valid]);
    expect((await run(model))?.nodes[0]?.sub).toBe("deux postes");
    expect(calls.length).toBeGreaterThan(1);
  });

  // QA 0.10.0-26 (W1072, K2) : un serveur qui refuse le niveau en 400
  // (issue 866). Le raisonnement bas reste demandé (décision de William) ;
  // la passe profite du même repli que la synthèse : une relance sans le
  // niveau, refus retenu pour les passes suivantes.
  it("relance une fois sans le niveau qu'un serveur refuse, et s'en souvient", async () => {
    resetReasoningEffortRejections();
    const refusal = new APICallError({
      message: "Bad Request",
      url: "http://llm.local/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 400,
      responseBody:
        '{"error":{"message":"unsupported reasoning_effort value: \'low\'"}}',
    });
    const effortOf = (call?: LanguageModelV3CallOptions) =>
      (call?.providerOptions?.local as { reasoningEffort?: string } | undefined)
        ?.reasoningEffort;
    try {
      const first = scripted([refusal, valid]);
      expect((await run(first.model))?.nodes[0]?.sub).toBe("deux postes");
      expect(first.calls.map(effortOf)).toEqual(["low", undefined]);

      const next = scripted([valid]);
      expect((await run(next.model))?.nodes[0]?.sub).toBe("deux postes");
      expect(next.calls.map(effortOf)).toEqual([undefined]);
    } finally {
      resetReasoningEffortRejections();
    }
  });

  // QA 0.10.0-6 (G1010) : sans réponse du modèle, la passe le dit (null) ;
  // l'appelant garde le schéma provisoire, tiré du seul croquis.
  it("rend null après des réponses illisibles", async () => {
    const { model } = scripted([unreadable]);
    expect(await run(model)).toBeNull();
  });

  it("rend null quand le modèle échoue", async () => {
    const { model } = scripted([new Error("serveur indisponible")]);
    expect(await run(model)).toBeNull();
  });

  // QA 0.10.0-6 (G1010) : un 1er essai au plafond de 4 000 jetons prend
  // ~94 s ; la relance (~25 à 40 s) doit avoir sa place dans le délai.
  it("laisse 180 s à la passe, relance comprise", () => {
    expect(SKETCH_CLEANUP_TIMEOUT_MS).toBe(180_000);
  });

  // Issue 984 : un 1er essai de 125 s (plafond atteint) ; la relance en
  // texte n'a plus le temps, la passe s'arrête à 1 requête.
  it("ne lance pas la relance en texte quand il reste moins d'une minute", async () => {
    let clock = 0;
    const { model, calls } = scripted([unreadable]);
    const slow = new MockLanguageModelV3({
      doGenerate: async (options) => {
        clock += 125_000;
        return model.doGenerate(options);
      },
    });
    const result = await cleanUpSketch({
      model: slow,
      providerId: "local",
      scene,
      note: "",
      transcript: "",
      now: () => clock,
    });
    expect(result).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("ne relance pas la passe quand il reste moins d'une minute", async () => {
    let clock = 0;
    const { model, calls } = scripted([unreadable]);
    const timed = new MockLanguageModelV3({
      doGenerate: async (options) => {
        clock += 65_000;
        return model.doGenerate(options);
      },
    });
    const result = await cleanUpSketch({
      model: timed,
      providerId: "local",
      scene,
      note: "",
      transcript: "",
      now: () => clock,
    });
    expect(result).toBeNull();
    // Un essai : la demande et sa relance en texte, puis plus rien.
    expect(calls).toHaveLength(2);
  });

  it("n'appelle pas le modèle pour un croquis vide", async () => {
    const { model, calls } = scripted([valid]);
    expect(await run(model, { ...scene, elements: [] })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("laisse remonter l'abandon demandé", async () => {
    const { model } = scripted([valid]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      cleanUpSketch({
        model,
        providerId: "local",
        scene,
        note: "",
        transcript: "",
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it("s'arrête au délai, nouvelles tentatives comprises : null", async () => {
    vi.useFakeTimers();
    try {
      const model = new MockLanguageModelV3({
        doGenerate: ({ abortSignal }) =>
          new Promise((_, reject) => {
            abortSignal?.addEventListener("abort", () =>
              reject(abortSignal.reason),
            );
          }),
      });
      const result = run(model);
      await vi.advanceTimersByTimeAsync(SKETCH_CLEANUP_TIMEOUT_MS + 1);
      expect(await result).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  // QA 0.10.0-5 (point 7) : à l'échéance, c'est la requête HTTP elle-même
  // qui est annulée (signal du fetch), pas seulement la promesse.
  it("annule la requête HTTP à l'échéance", async () => {
    vi.useFakeTimers();
    try {
      const signals: AbortSignal[] = [];
      const provider = createOpenAICompatible({
        name: "local",
        baseURL: "http://127.0.0.1:9/v1",
        fetch: (_input, init) =>
          new Promise((_, reject) => {
            const signal = init?.signal as AbortSignal;
            signals.push(signal);
            signal.addEventListener("abort", () => reject(signal.reason));
          }),
      });
      const result = run(provider.chatModel("qwen"));
      await vi.advanceTimersByTimeAsync(SKETCH_CLEANUP_TIMEOUT_MS + 1);
      await result;
      expect(signals.length).toBeGreaterThan(0);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // Spec § 12.4 et 12.8 (issue 971) : température fixée, langue et
  // consigne de l'utilisateur transmises.
  it("fixe la température et transmet langue et consigne", async () => {
    const { model, calls } = scripted([valid]);
    await cleanUpSketch({
      model,
      providerId: "local",
      scene,
      note: "",
      transcript: "",
      language: "fr",
      instruction: "Ajoute la livraison.",
    });
    // Banc 12c : 0,5 donne les types justes (24/24) et la médiane la plus
    // courte ; 0 et 0,2 : 20/24.
    expect(calls[0]?.temperature).toBe(0.5);
    const prompt = JSON.stringify(calls[0]?.prompt);
    expect(prompt).toContain("Meeting language: French (fr)");
    expect(prompt).toContain("User request:\\nAjoute la livraison.");
  });
});
