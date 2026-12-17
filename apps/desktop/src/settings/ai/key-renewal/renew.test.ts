import { describe, expect, it, vi } from "vitest";

import { createFakeGateway, gatewayKey } from "./fake-gateway";
import { apiRoot, gatewayKeyId } from "./gateway";
import { renewKey, renewedKeyName } from "./renew";

const NOW_MS = Date.UTC(2026, 11, 12);
const NOW_S = NOW_MS / 1000;
const DAY_S = 86_400;

function setup(options: Parameters<typeof createFakeGateway>[0] = {}) {
  const gateway = createFakeGateway(options);
  const save = vi.fn(async () => true);
  const deps = { fetcher: gateway.fetcher, save, now: () => NOW_MS };
  const baseUrl = `${gateway.origin}/v1`;
  return { gateway, save, deps, baseUrl };
}

describe("clé de passerelle", () => {
  it("reads the key id from the token, never from another key shape", () => {
    expect(gatewayKeyId(gatewayKey(42))).toBe(42);
    expect(gatewayKeyId("sk-proj-abcdefghijklmnopqrstuvwxyz")).toBeNull();
    expect(gatewayKeyId("sk-a.bm90LWpzb24.c")).toBeNull();
    expect(gatewayKeyId("")).toBeNull();
  });

  it("keeps the API root of the saved address", () => {
    expect(apiRoot("https://gw.example.test/v1/")).toBe(
      "https://gw.example.test/v1",
    );
    expect(apiRoot("https://gw.example.test/v1/realtime")).toBe(
      "https://gw.example.test/v1",
    );
    expect(apiRoot("https://gw.example.test")).toBe(
      "https://gw.example.test/v1",
    );
  });

  it("names the new key after the computer and the day", () => {
    expect(renewedKeyName("poste-12", NOW_MS)).toBe(
      "Syntheo – poste-12 – 2026-12-12",
    );
    expect(renewedKeyName(null, NOW_MS)).toBe("Syntheo – poste – 2026-12-12");
  });
});

describe("renouvellement", () => {
  it("never calls a server whose key is not a gateway key", async () => {
    const { gateway, deps, baseUrl } = setup();
    const outcome = await renewKey(
      { baseUrl, apiKey: "sk-proj-abcdefghijklmnop", keyName: "n" },
      deps,
    );
    expect(outcome).toEqual({ status: "unsupported" });
    expect(gateway.requests).toEqual([]);
  });

  it("leaves a server without /v1/keys alone", async () => {
    const { gateway, deps, baseUrl, save } = setup({ keysStatus: 404 });
    const apiKey = gateway.addKey(NOW_S + 5 * DAY_S);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome).toEqual({ status: "unsupported" });
    expect(gateway.requests.map((r) => r.method)).toEqual(["GET"]);
    expect(save).not.toHaveBeenCalled();
  });

  it("does nothing more than 30 days before expiry", async () => {
    const { gateway, deps, baseUrl, save } = setup();
    const apiKey = gateway.addKey(NOW_S + 40 * DAY_S);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome).toEqual({ status: "not_due", expires: NOW_S + 40 * DAY_S });
    expect(gateway.requests.every((r) => r.method === "GET")).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("creates, checks, saves the new key, then revokes the old one", async () => {
    const { gateway, deps, baseUrl, save } = setup();
    const apiKey = gateway.addKey(NOW_S + 10 * DAY_S);
    const outcome = await renewKey(
      { baseUrl, apiKey, keyName: "Syntheo – poste – 2026-12-12" },
      deps,
    );
    expect(outcome).toEqual({
      status: "renewed",
      expires: 2_000_000_000,
      oldRevoked: true,
    });
    const [old, renewed] = gateway.keys;
    expect(old!.revoked).toBe(true);
    expect(renewed!.revoked).toBe(false);
    expect(renewed!.name).toBe("Syntheo – poste – 2026-12-12");
    expect(save).toHaveBeenCalledWith(renewed!.value, apiKey);
    // Création sans durée : la durée maximale du serveur.
    expect(gateway.requests.find((r) => r.method === "POST")?.body).toEqual({
      name: "Syntheo – poste – 2026-12-12",
    });
    // Rien ne part ailleurs que vers l'adresse enregistrée.
    expect(
      gateway.requests.every((r) => r.url.startsWith(`${gateway.origin}/v1/`)),
    ).toBe(true);
    expect(JSON.stringify(outcome)).not.toContain("sk-");
  });

  it("tries a shorter lifetime when the server refuses the default", async () => {
    const { gateway, deps, baseUrl } = setup({ createStatuses: [422, 400] });
    const apiKey = gateway.addKey(NOW_S + 3 * DAY_S);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome.status).toBe("renewed");
    const posts = gateway.requests.filter((r) => r.method === "POST");
    expect(posts.map((r) => (r.body as { expires?: number }).expires)).toEqual([
      undefined,
      NOW_S + 365 * DAY_S,
      NOW_S + 180 * DAY_S,
    ]);
  });

  it("keeps the old key when the new one is not accepted", async () => {
    const { gateway, deps, baseUrl, save } = setup({ rejectNewKeys: true });
    const apiKey = gateway.addKey(NOW_S + 10 * DAY_S);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome).toEqual({
      status: "failed",
      step: "verify",
      expires: NOW_S + 10 * DAY_S,
    });
    expect(save).not.toHaveBeenCalled();
    const [old, created] = gateway.keys;
    expect(old!.revoked).toBe(false);
    expect(created!.revoked).toBe(true);
  });

  it("withdraws the new key when the saved key changed meanwhile", async () => {
    const { gateway, deps, baseUrl, save } = setup();
    save.mockResolvedValue(false);
    const apiKey = gateway.addKey(NOW_S + 10 * DAY_S);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome).toMatchObject({ status: "failed", step: "save" });
    expect(gateway.keys.map((key) => key.revoked)).toEqual([false, true]);
  });

  it("reports a network failure, and succeeds on the next try", async () => {
    const { gateway, deps, baseUrl } = setup({ networkFailures: 1 });
    const apiKey = gateway.addKey(NOW_S + 10 * DAY_S);
    expect(await renewKey({ baseUrl, apiKey, keyName: "n" }, deps)).toEqual({
      status: "failed",
      step: "transient",
      expires: null,
    });
    expect(gateway.keys).toHaveLength(1);
    const outcome = await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    expect(outcome.status).toBe("renewed");
  });

  it("does nothing when the current key is not in the list", async () => {
    const { gateway, deps, baseUrl, save } = setup();
    gateway.addKey(NOW_S + 10 * DAY_S);
    const stranger = gatewayKey(99);
    gateway.keys[0]!.value = stranger;
    const outcome = await renewKey(
      { baseUrl, apiKey: stranger, keyName: "n" },
      deps,
    );
    expect(outcome).toEqual({ status: "unsupported" });
    expect(save).not.toHaveBeenCalled();
  });

  it("never writes a key to the logs, whatever happens", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map(
      (level) => vi.spyOn(console, level).mockImplementation(() => {}),
    );
    for (const options of [
      {},
      { rejectNewKeys: true },
      { networkFailures: 1 },
      { createStatuses: [500] },
    ]) {
      const { gateway, deps, baseUrl } = setup(options);
      const apiKey = gateway.addKey(NOW_S + 10 * DAY_S);
      await renewKey({ baseUrl, apiKey, keyName: "n" }, deps);
    }
    for (const spy of spies) {
      for (const args of spy.mock.calls) {
        expect(JSON.stringify(args)).not.toContain("sk-");
      }
      spy.mockRestore();
    }
  });
});
