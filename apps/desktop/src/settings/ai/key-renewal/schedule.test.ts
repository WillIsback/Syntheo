import { describe, expect, it, vi } from "vitest";

import { gatewayKey } from "./fake-gateway";
import type { RenewOutcome } from "./renew";
import {
  type RenewalState,
  type ServerToCheck,
  expiringServer,
  runRenewals,
} from "./schedule";

const NOW = Date.UTC(2026, 11, 12, 9);
const HOUR = 3_600_000;
const DAY_S = 86_400;

const llm: ServerToCheck = {
  type: "llm",
  providerId: "openai",
  baseUrl: "https://gw.example.test/v1",
  apiKey: gatewayKey(3),
};
const stt: ServerToCheck = {
  type: "stt",
  providerId: "openai",
  baseUrl: "https://stt.example.test/v1",
  apiKey: gatewayKey(4),
};

function run(
  servers: ServerToCheck[],
  state: RenewalState,
  outcome: RenewOutcome | ((server: ServerToCheck) => RenewOutcome),
  { now = NOW, listening = false } = {},
) {
  const renew = vi.fn(async (server: ServerToCheck) =>
    typeof outcome === "function" ? outcome(server) : outcome,
  );
  return runRenewals(servers, state, {
    renew,
    now: () => now,
    isListening: () => listening,
  }).then((next) => ({ next, renew }));
}

describe("calendrier du renouvellement", () => {
  it("checks each server, summary and transcription, with its own address", async () => {
    const { next, renew } = await run(
      [llm, stt],
      {},
      {
        status: "not_due",
        expires: 1_900_000_000,
      },
    );
    expect(renew.mock.calls.map(([server]) => server.baseUrl)).toEqual([
      llm.baseUrl,
      stt.baseUrl,
    ]);
    expect(next["llm:openai"]).toMatchObject({
      baseUrl: llm.baseUrl,
      keyId: 3,
      status: "ok",
      expires: 1_900_000_000,
    });
    expect(next["stt:openai"]).toMatchObject({ keyId: 4, status: "ok" });
    // Ni la clé ni un morceau de clé dans l'état enregistré.
    expect(JSON.stringify(next)).not.toContain("sk-");
  });

  it("never sends another kind of key, and remembers it", async () => {
    const other = { ...llm, apiKey: "sk-proj-abcdefghijklmnopqrstuvwx" };
    const { next, renew } = await run([other], {}, { status: "unsupported" });
    expect(renew).not.toHaveBeenCalled();
    expect(next["llm:openai"]).toMatchObject({ status: "unsupported" });
  });

  it("does not ask an unsupported server again at each launch", async () => {
    const first = await run([llm], {}, { status: "unsupported" });
    const second = await run(
      [llm],
      first.next,
      { status: "unsupported" },
      {
        now: NOW + 40 * 24 * HOUR,
      },
    );
    expect(second.renew).not.toHaveBeenCalled();
    // Une autre clé ou une autre adresse se vérifie à nouveau.
    const third = await run([{ ...llm, apiKey: gatewayKey(5) }], first.next, {
      status: "unsupported",
    });
    expect(third.renew).toHaveBeenCalledTimes(1);
  });

  it("checks a server at most once a day", async () => {
    const outcome: RenewOutcome = { status: "not_due", expires: 1_900_000_000 };
    const first = await run([llm], {}, outcome);
    const again = await run([llm], first.next, outcome, {
      now: NOW + 5 * HOUR,
    });
    expect(again.renew).not.toHaveBeenCalled();
    const tomorrow = await run([llm], first.next, outcome, {
      now: NOW + 25 * HOUR,
    });
    expect(tomorrow.renew).toHaveBeenCalledTimes(1);
  });

  it("waits while a meeting is being recorded", async () => {
    const { next, renew } = await run(
      [llm],
      {},
      { status: "unsupported" },
      {
        listening: true,
      },
    );
    expect(renew).not.toHaveBeenCalled();
    expect(next).toEqual({});
  });

  it("retries a failure the next day, and warns after repeated failures", async () => {
    const expires = NOW / 1000 + 6 * DAY_S;
    const failed: RenewOutcome = {
      status: "failed",
      step: "transient",
      expires: null,
    };
    const first = await run(
      [llm],
      {},
      { status: "failed", step: "create", expires },
    );
    expect(first.next["llm:openai"]).toMatchObject({
      status: "failing",
      failures: 1,
      expires,
    });
    expect(expiringServer(first.next)).toBeNull();
    const second = await run([llm], first.next, failed, {
      now: NOW + 25 * HOUR,
    });
    expect(second.renew).toHaveBeenCalledTimes(1);
    expect(second.next["llm:openai"]).toMatchObject({ failures: 2, expires });
    expect(expiringServer(second.next)).toEqual({ type: "llm", expires });
    const fixed = await run(
      [llm],
      second.next,
      { status: "renewed", expires: 1_900_000_000, oldRevoked: true },
      { now: NOW + 50 * HOUR },
    );
    expect(fixed.next["llm:openai"]).toMatchObject({
      status: "ok",
      failures: 0,
    });
    expect(expiringServer(fixed.next)).toBeNull();
  });

  it("forgets servers that are no longer configured", async () => {
    const { next } = await run(
      [llm],
      {
        "stt:openai": {
          baseUrl: stt.baseUrl,
          keyId: 4,
          status: "ok",
          checkedAt: NOW,
          failures: 0,
          expires: null,
        },
      },
      { status: "no_expiry" },
    );
    expect(Object.keys(next)).toEqual(["llm:openai"]);
  });
});
