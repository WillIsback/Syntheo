import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { MockLanguageModelV3 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import type { SketchScene } from "../sketch/scene";
import { cleanUpSketch, SKETCH_CLEANUP_TIMEOUT_MS } from "./pass";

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
  title: "",
  direction: "droite",
  groups: [],
  nodes: [{ id: "postes", label: "Postes", source: "croquis" }],
  links: [],
});
const empty = JSON.stringify({
  type: "flux",
  title: "",
  direction: "droite",
  groups: [],
  nodes: [],
  links: [],
});

function run(model: MockLanguageModelV3, s: SketchScene = scene) {
  return cleanUpSketch({
    model,
    providerId: "local",
    scene: s,
    note: "Pilote en mars.",
    transcript: "On garde deux postes.",
  });
}

describe("passe « mise au propre » (§ 4.2)", () => {
  it("renvoie le schéma réparé et demande un raisonnement bas", async () => {
    const { model, calls } = scripted([valid]);
    const diagram = await run(model);
    expect(diagram?.nodes).toEqual([
      { id: "postes", label: "Postes", source: "croquis" },
    ]);
    expect(calls[0]?.providerOptions).toEqual({
      local: { reasoningEffort: "low" },
    });
    const prompt = JSON.stringify(calls[0]?.prompt);
    expect(prompt).toContain("rectangle r1 « Postes »");
    expect(prompt).toContain("On garde deux postes.");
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

  it("refait une demande quand la réparation ne laisse rien", async () => {
    const { model, calls } = scripted([empty, valid]);
    expect(await run(model)).not.toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("abandonne après une seconde réponse inutilisable : le croquis reste", async () => {
    const { model, calls } = scripted([empty]);
    expect(await run(model)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("renvoie null quand le modèle échoue", async () => {
    const { model } = scripted([new Error("serveur indisponible")]);
    expect(await run(model)).toBeNull();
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

  it("abandonne après 120 s, nouvelles tentatives comprises", async () => {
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
});
