import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { APICallError, generateText, wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, expect, it, vi } from "vitest";

import { ReasoningEffortRow } from "./server-card";

import {
  reasoningEffortConnection,
  reasoningEffortMiddleware,
  resetReasoningEffortRejections,
} from "~/ai/reasoning-effort";
import { messages as englishMessages } from "~/i18n/locales/en/messages";
import { messages as frenchMessages } from "~/i18n/locales/fr/messages";

// Issue 866 : un niveau refusé par le serveur n'est pas appliqué ; le
// réglage le dit, en français comme en anglais.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

const CONN = {
  providerId: "custom",
  modelId: "qwen",
  baseUrl: "http://llm.local/v1",
  apiKey: "",
  reasoningEffort: "medium",
};

vi.mock("~/settings/queries", () => ({ useSetSettingValue: () => vi.fn() }));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => ({ current_llm_reasoning_effort: "medium" }),
}));

afterEach(() => {
  cleanup();
  resetReasoningEffortRejections();
  i18n.activate("en");
});

function renderRow(locale: "en" | "fr") {
  i18n.load(locale, locale === "fr" ? frenchMessages : englishMessages);
  i18n.activate(locale);
  render(
    <I18nProvider i18n={i18n}>
      <ReasoningEffortRow
        connection={reasoningEffortConnection(CONN.baseUrl, CONN.modelId)}
      />
    </I18nProvider>,
  );
}

async function serverRefusesMedium() {
  const model = wrapLanguageModel({
    model: new MockLanguageModelV3({
      doGenerate: (options) =>
        (options.providerOptions?.custom as { reasoningEffort?: string })
          ?.reasoningEffort
          ? Promise.reject(
              new APICallError({
                message: "Bad Request",
                url: "http://llm.local/v1/chat/completions",
                requestBodyValues: {},
                statusCode: 400,
                responseBody: "unsupported reasoning_effort value: 'medium'",
              }),
            )
          : Promise.resolve({
              content: [{ type: "text", text: "ok" }],
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: {
                  total: 1,
                  noCache: 1,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 1, text: 1, reasoning: 0 },
              },
              warnings: [],
            }),
    }),
    middleware: reasoningEffortMiddleware(
      "custom",
      reasoningEffortConnection(CONN.baseUrl, CONN.modelId),
      "medium",
    ),
  });
  await act(async () => {
    await generateText({ model, prompt: "x", maxRetries: 0 });
  });
}

it("dit en français que le niveau refusé n'est pas appliqué", async () => {
  renderRow("fr");
  expect(screen.queryByRole("status")).toBeNull();

  await serverRefusesMedium();

  expect(screen.getByRole("status").textContent).toBe(
    "Le serveur refuse le niveau Moyen pour ce modèle\u00a0: les requêtes partent sans lui. Choisissez Auto ou un autre niveau.",
  );
});

it("says it in English", async () => {
  renderRow("en");
  await serverRefusesMedium();
  expect(screen.getByRole("status").textContent).toBe(
    "The server refused the Medium level for this model: requests are sent without it. Choose Auto or another level.",
  );
});
