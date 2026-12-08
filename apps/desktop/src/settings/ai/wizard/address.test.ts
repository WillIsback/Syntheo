import { expect, test } from "vitest";

import { checkWizardAddress } from "./address";

test.each([
  ["", { kind: "empty" }],
  ["   ", { kind: "empty" }],
  ["api.example.org", { kind: "invalid", problem: "not_a_url" }],
  ["ftp://api.example.org", { kind: "invalid", problem: "not_https" }],
  ["http://8.8.8.8/v1", { kind: "invalid", problem: "public_http" }],
  [
    "https://user:pw@api.example.org/v1",
    { kind: "invalid", problem: "credentials" },
  ],
  [
    "  https://api.example.org/v1  ",
    { kind: "ok", url: "https://api.example.org/v1" },
  ],
  ["http://localhost:8000/v1", { kind: "ok", url: "http://localhost:8000/v1" }],
  [
    "http://192.168.1.20:8000/v1",
    {
      kind: "cleartext",
      url: "http://192.168.1.20:8000/v1",
      host: "192.168.1.20:8000",
    },
  ],
])("%s", (raw, expected) => expect(checkWizardAddress(raw)).toEqual(expected));
