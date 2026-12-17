import { describe, expect, it } from "vitest";

import { describeServiceError, sanitizeErrorText } from "./service-error";

// Issue 713 : messages traduits et utiles, sans URL complète ni clé.
describe("describeServiceError", () => {
  it("explains raw transport and server errors without the address", () => {
    const cases: Array<[unknown, RegExp]> = [
      [
        new Error(
          "error sending request for url (http://192.168.1.87:8000/v1/chat/completions)",
        ),
        /could not be reached/,
      ],
      [
        new Error('UnexpectedStatus { status: 500, body: "boom" }'),
        /returned an error \(500\)/,
      ],
      [
        "Authentication failed. Please check your API key in settings.",
        /rejected the API key/,
      ],
      ["end of stream", /connection to the server was interrupted/],
      [new Error("Request timed out"), /took too long/],
      [new Error("HTTP 429 Too Many Requests"), /busy or the quota/],
      [new Error("status code 403"), /refused the request/],
      [
        new Error(
          "This proposal is stale. The meeting changed after it was created.",
        ),
        /out of date/,
      ],
      [
        new Error("Not enough transcript recorded to summarize."),
        /Not enough transcript/,
      ],
    ];
    for (const [error, expected] of cases) {
      const message = describeServiceError(error);
      expect(message, String(error)).toMatch(expected);
      expect(message).not.toMatch(/http:\/\//);
    }
  });

  it("cleans an unknown message: host only, secrets masked, bounded", () => {
    const text = sanitizeErrorText(
      "weird failure at https://llm.example.com/v1/x?key=1 with Bearer abcdefghijkl and sk-1234567890abcdef",
    );
    expect(text).toContain("llm.example.com");
    expect(text).not.toContain("https://");
    expect(text).not.toContain("abcdefghijkl");
    expect(text).not.toContain("sk-1234567890abcdef");
    expect(sanitizeErrorText("x".repeat(500)).length).toBe(200);
    expect(sanitizeErrorText("x".repeat(1500), 1000).length).toBe(1000);
    expect(describeServiceError(new Error(""))).toMatch(/Something went wrong/);
  });

  // Issue 861 : l'échec d'un import d'agent montrait le message Rust brut
  // (« HttpMiddleware(Reqwest(…)) »), coupé à 200 caractères avant d'être lu.
  it("reads a raw reqwest connection error, even when cut", () => {
    const raw =
      'HttpMiddleware(Reqwest(reqwest::Error { kind: Request, url: "http://127.0.0.1:9/v1/audio/transcriptions", source: hyper_util::client::legacy::Error(Connect, ConnectError("tcp connect error", 127.0.0.1:9, Os { code: 111, kind: ConnectionRefused, message: "Connection refused" })) }))';
    expect(describeServiceError(new Error(raw))).toMatch(
      /could not be reached/,
    );
    expect(describeServiceError(new Error(sanitizeErrorText(raw)))).toMatch(
      /could not be reached/,
    );
    expect(
      describeServiceError(
        new Error(
          "HttpMiddleware(Reqwest(reqwest::Error { kind: Request, source: TimedOut }))",
        ),
      ),
    ).toMatch(/took too long/);
  });

  // Issue 955 : le serveur tombé pendant la transcription donnait l'erreur
  // reqwest brute « …SendRequest, hyper::Error(IncompleteMessage)… ».
  it("reads a connection lost during the request, even when cut", () => {
    const raw =
      'HttpMiddleware(Reqwest(reqwest::Error { kind: Request, url: "http://127.0.0.1:8080/v1/audio/transcriptions?model=whisper-large-v3&language=fr&response_format=verbose_json", source: hyper_util::client::legacy::Error(SendRequest, hyper::Error(IncompleteMessage)) }))';
    expect(describeServiceError(new Error(raw))).toMatch(/was interrupted/);
    expect(describeServiceError(new Error(sanitizeErrorText(raw)))).toMatch(
      /was interrupted/,
    );
    expect(
      describeServiceError(
        new Error(
          "error sending request for url (http://127.0.0.1:8080/v1/audio/transcriptions): connection closed before message completed",
        ),
      ),
    ).toMatch(/was interrupted/);
  });

  // Issue 957 : le chat montrait « AI_APICallError: Bad Request » brut, et
  // le nettoyage changeait les espaces insécables du français en espaces.
  it("reads an HTTP reason phrase or status code without a number in the text", () => {
    expect(
      describeServiceError(new Error("AI_APICallError: Bad Request")),
    ).toMatch(/could not process this request \(400\)/);
    expect(
      describeServiceError(
        Object.assign(new Error("Bad Request"), { statusCode: 400 }),
      ),
    ).toMatch(/could not process this request \(400\)/);
    expect(
      describeServiceError(new Error("AI_APICallError: Internal Server Error")),
    ).toMatch(/returned an error \(500\)/);
  });

  it("keeps non-breaking spaces of a translated message", () => {
    const french =
      "Le format utilise une variable inconnue\u00a0: participants. Variables permises\u00a0: language, current_date.";
    expect(sanitizeErrorText(french)).toBe(french);
    expect(describeServiceError(new Error(french))).toBe(french);
    expect(sanitizeErrorText("a\u202f;  b\n c")).toBe("a\u202f; b c");
  });

  it("does not read a status code in unrelated numbers", () => {
    expect(describeServiceError(new Error("disk has 500 GB free"))).toBe(
      "disk has 500 GB free",
    );
  });
});
