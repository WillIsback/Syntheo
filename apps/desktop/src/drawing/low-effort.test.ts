import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cleanUpSketch } from "./describe/pass";
import type { SketchScene } from "./sketch/scene";
import { providerIdOf } from "./summary/sketch-cleanups";

import { createLanguageModel } from "~/ai/hooks/useLLMConnection";
import {
  type ReasoningEffort,
  resetReasoningEffortRejections,
} from "~/ai/reasoning-effort";

// QA 0.10.0-27 (G1074, K4a) : réglage sur Auto, la mise au propre partait
// SANS reasoning_effort. Les tests à MockLanguageModelV3 ne voyaient rien :
// ici le modèle est celui de l'app (createOpenAICompatible et les mêmes
// enveloppes), et c'est le corps HTTP envoyé qui est lu.
const bodies: Array<Record<string, unknown>> = [];
let refuse: (body: Record<string, unknown>) => boolean = () => false;

vi.mock("~/ai/provider-fetch", () => ({
  providerFetch: async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    if (refuse(body)) {
      return new Response(
        JSON.stringify({
          error: {
            message: `unsupported reasoning_effort value: '${String(body.reasoning_effort)}'`,
            type: "BadRequestError",
            code: 400,
          },
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        id: "c1",
        object: "chat.completion",
        created: 0,
        model: "qwen",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: JSON.stringify({
                type: "flux",
                details: [{ id: "postes", sub: "deux postes" }],
              }),
            },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  },
}));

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

function appModel(reasoningEffort: ReasoningEffort) {
  return createLanguageModel({
    providerId: "custom",
    modelId: "qwen",
    baseUrl: "http://llm.local/v1",
    apiKey: "",
    reasoningEffort,
  });
}

async function cleanUp(reasoningEffort: ReasoningEffort) {
  const model = appModel(reasoningEffort);
  return cleanUpSketch({
    model,
    // Comme sketch-cleanups.ts.
    providerId: providerIdOf(model),
    scene,
    note: "Pilote en mars.",
    transcript: "On garde deux postes.",
  });
}

beforeEach(() => {
  bodies.length = 0;
  refuse = () => false;
  resetReasoningEffortRejections();
});
afterEach(() => resetReasoningEffortRejections());

describe("raisonnement bas de la mise au propre, corps HTTP réel", () => {
  it("envoie reasoning_effort=low avec le réglage sur Auto", async () => {
    expect((await cleanUp("default"))?.nodes[0]?.sub).toBe("deux postes");
    expect(bodies.map((body) => body.reasoning_effort)).toEqual(["low"]);
  });

  it("garde « low » même quand la connexion est réglée sur Moyen", async () => {
    await cleanUp("medium");
    expect(bodies.map((body) => body.reasoning_effort)).toEqual(["low"]);
  });

  it("relance sans le niveau refusé en 400, puis s'en souvient", async () => {
    refuse = (body) => body.reasoning_effort !== undefined;
    expect((await cleanUp("default"))?.nodes[0]?.sub).toBe("deux postes");
    expect(bodies.map((body) => body.reasoning_effort)).toEqual([
      "low",
      undefined,
    ]);

    bodies.length = 0;
    expect((await cleanUp("default"))?.nodes[0]?.sub).toBe("deux postes");
    expect(bodies.map((body) => body.reasoning_effort)).toEqual([undefined]);
  });
});
