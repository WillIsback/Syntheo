import type { LanguageModelV3CallOptions } from "@ai-sdk/provider";
import { APICallError, generateText, streamText, wrapLanguageModel } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";

import {
  isReasoningEffortRejected,
  reasoningEffortMiddleware,
  resetReasoningEffortRejections,
} from "./reasoning-effort";

// Issue 866 : vLLM refusait `reasoning_effort: "medium"` en 400 sur un modèle
// qui n'accepte que off, low, high et xhigh ; toute synthèse et tout chat
// échouaient. La requête est relancée une fois sans ce paramètre, et le refus
// est retenu pour ce serveur et ce modèle.

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};
const CONNECTION = "http://llm.local/v1|qwen";

function refusal() {
  return new APICallError({
    message: "Bad Request",
    url: "http://llm.local/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 400,
    responseBody:
      '{"error":{"message":"unsupported reasoning_effort value: \'medium\', expected one of (\'xhigh\', \'high\', \'low\', \'off\')","type":"BadRequestError","code":400}}',
  });
}

function effortOf(options: LanguageModelV3CallOptions) {
  return (options.providerOptions?.custom as { reasoningEffort?: string })
    ?.reasoningEffort;
}

function refusingModel(refuse: (effort: string | undefined) => Error | null) {
  const efforts: (string | undefined)[] = [];
  const model = new MockLanguageModelV3({
    doGenerate: (options) => {
      efforts.push(effortOf(options));
      const error = refuse(effortOf(options));
      if (error) return Promise.reject(error);
      return Promise.resolve({
        content: [{ type: "text", text: "Synthèse" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage,
        warnings: [],
      });
    },
    doStream: (options) => {
      efforts.push(effortOf(options));
      const error = refuse(effortOf(options));
      if (error) return Promise.reject(error);
      return Promise.resolve({
        stream: simulateReadableStream({
          chunks: [
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Réponse" },
            { type: "text-end", id: "t" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage,
            },
          ],
        }),
      });
    },
  });
  return {
    model: wrapLanguageModel({
      model,
      middleware: reasoningEffortMiddleware("custom", CONNECTION, "medium"),
    }),
    efforts,
  };
}

afterEach(() => {
  resetReasoningEffortRejections();
});

describe("reasoningEffortMiddleware", () => {
  it("sends the chosen level when the server accepts it", async () => {
    const { model, efforts } = refusingModel(() => null);
    const { text } = await generateText({ model, prompt: "x" });
    expect(text).toBe("Synthèse");
    expect(efforts).toEqual(["medium"]);
    expect(isReasoningEffortRejected(CONNECTION, "medium")).toBe(false);
  });

  it("retries once without the level after a 400 on reasoning_effort, then skips it", async () => {
    const { model, efforts } = refusingModel((effort) =>
      effort ? refusal() : null,
    );

    const { text } = await generateText({ model, prompt: "x", maxRetries: 0 });
    expect(text).toBe("Synthèse");
    expect(efforts).toEqual(["medium", undefined]);
    expect(isReasoningEffortRejected(CONNECTION, "medium")).toBe(true);
    expect(isReasoningEffortRejected(CONNECTION, "high")).toBe(false);

    // Requête suivante : le niveau refusé n'est plus envoyé.
    await generateText({ model, prompt: "y", maxRetries: 0 });
    expect(efforts).toEqual(["medium", undefined, undefined]);
  });

  it("does the same for a streamed chat answer", async () => {
    const { model, efforts } = refusingModel((effort) =>
      effort ? refusal() : null,
    );
    const result = streamText({ model, prompt: "x", maxRetries: 0 });
    expect(await result.text).toBe("Réponse");
    expect(efforts).toEqual(["medium", undefined]);
    expect(isReasoningEffortRejected(CONNECTION, "medium")).toBe(true);
  });

  it("keeps any other error and does not retry", async () => {
    const other = new APICallError({
      message: "Bad Request",
      url: "http://llm.local/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 400,
      responseBody: '{"error":{"message":"context length exceeded"}}',
    });
    const { model, efforts } = refusingModel(() => other);
    await expect(
      generateText({ model, prompt: "x", maxRetries: 0 }),
    ).rejects.toThrow();
    expect(efforts).toEqual(["medium"]);
    expect(isReasoningEffortRejected(CONNECTION, "medium")).toBe(false);
  });
});
