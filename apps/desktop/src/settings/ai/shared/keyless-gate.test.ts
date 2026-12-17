import { expect, it } from "vitest";

import { keylessServerGate } from "./keyless-gate";

// Issues 939 et 943 : règle commune à la synthèse et à la transcription.
const SERVER = "https://transcription.exemple.fr/v1";
const keyless = { baseUrl: SERVER, apiKey: "" };

it("waits for the keyless probe, then asks for the key on a refusal", () => {
  expect(
    keylessServerGate(keyless, {
      baseUrl: SERVER,
      refused: false,
      settled: false,
    }),
  ).toBe("pending");
  expect(
    keylessServerGate(keyless, {
      baseUrl: SERVER,
      refused: true,
      settled: true,
    }),
  ).toBe("key_missing");
});

it("keeps a server that answers without a key", () => {
  expect(
    keylessServerGate(keyless, {
      baseUrl: SERVER,
      refused: false,
      settled: true,
    }),
  ).toBe("open");
});

it("ignores a saved key and a probe of another address", () => {
  const refused = { baseUrl: SERVER, refused: true, settled: true };
  expect(
    keylessServerGate({ baseUrl: SERVER, apiKey: "cle-fictive" }, refused),
  ).toBe("open");
  expect(
    keylessServerGate(
      { baseUrl: "https://autre.exemple.fr/v1", apiKey: "" },
      refused,
    ),
  ).toBe("open");
});
