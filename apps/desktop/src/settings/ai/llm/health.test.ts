import { describe, expect, test } from "vitest";

import { llmHealthErrorMessage } from "./health";

describe("llmHealthErrorMessage", () => {
  test("prefers provider error payloads over a generic Bad Request", () => {
    expect(
      llmHealthErrorMessage({
        message: "Bad Request",
        data: { error: { message: "missing ChatGPT-Account-ID" } },
      }),
    ).toBe("missing ChatGPT-Account-ID");
  });

  test("reads JSON response bodies", () => {
    expect(
      llmHealthErrorMessage({
        message: "Bad Request",
        responseBody: '{"error":{"message":"invalid_model"}}',
      }),
    ).toBe("invalid_model");
  });

  test("reads Codex FastAPI detail payloads", () => {
    expect(
      llmHealthErrorMessage({
        message: "Bad Request",
        data: { detail: "Unsupported parameter: max_output_tokens" },
      }),
    ).toBe("Unsupported parameter: max_output_tokens");
  });

  test("falls back to the first useful error line", () => {
    expect(
      llmHealthErrorMessage({
        message: 'Bad Request\nRequest body: {"prompt":"Hi"}',
      }),
    ).toBe("Bad Request");
  });

  // Issue 908 : jamais « Unknown error » à l'écran ; sans détail, la carte
  // dit seulement que le modèle n'a pas répondu.
  test.each([undefined, null, "tls failure", {}, { message: "  " }])(
    "gives no detail rather than an English placeholder (%s)",
    (error) => {
      expect(llmHealthErrorMessage(error)).toBeUndefined();
    },
  );
});
