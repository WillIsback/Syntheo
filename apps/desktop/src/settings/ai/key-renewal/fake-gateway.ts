import type { Fetcher } from "./gateway";

// Faux serveur compatible OpenGateLLM pour les essais (issue 920) : clés
// « sk- » + JWT non signé portant `token_id`, liste paginée, création,
// révocation, `/v1/models` réservé aux clés actives.

type StoredKey = {
  id: number;
  name: string;
  value: string;
  expires: number | null;
  revoked: boolean;
};

function base64Url(text: string): string {
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function gatewayKey(id: number, expires: number | null = null): string {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const claims = base64Url(
    JSON.stringify({ user_id: 7, token_id: id, expires }),
  );
  return `sk-${header}.${claims}.c2lnbmF0dXJl`;
}

export type FakeGatewayOptions = {
  origin?: string;
  /** Statut forcé de `GET /v1/keys` (serveur qui n'est pas une passerelle). */
  keysStatus?: number;
  /** Statuts de `POST /v1/keys`, consommés dans l'ordre, puis 201. */
  createStatuses?: number[];
  /** `/v1/models` refuse les nouvelles clés. */
  rejectNewKeys?: boolean;
  /** Nombre d'appels qui échouent en erreur réseau avant de répondre. */
  networkFailures?: number;
};

export function createFakeGateway(options: FakeGatewayOptions = {}) {
  const origin = options.origin ?? "https://gateway.example.test";
  const keys: StoredKey[] = [];
  const requests: { method: string; url: string; body?: unknown }[] = [];
  const createStatuses = [...(options.createStatuses ?? [])];
  let networkFailures = options.networkFailures ?? 0;
  let nextId = 1;

  const addKey = (expires: number | null, name = "clé de départ") => {
    const id = nextId++;
    const value = gatewayKey(id, expires);
    keys.push({ id, name, value, expires, revoked: false });
    return value;
  };

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetcher: Fetcher = async (input, init) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const body =
      typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    requests.push({ method, url: url.toString(), body });
    if (networkFailures > 0) {
      networkFailures -= 1;
      throw new TypeError("network down");
    }
    if (url.origin !== origin) throw new TypeError("unknown host");
    const auth = new Headers(init.headers).get("Authorization") ?? "";
    const caller = keys.find((key) => `Bearer ${key.value}` === auth);
    if (!caller || caller.revoked) return json(401, { detail: "invalid key" });

    const path = url.pathname;
    if (path === "/v1/models" && method === "GET") {
      if (options.rejectNewKeys && caller.id !== 1) {
        return json(401, { detail: "invalid key" });
      }
      return json(200, { object: "list", data: [{ id: "chat-model" }] });
    }
    if (path === "/v1/keys" && method === "GET") {
      if (options.keysStatus) return json(options.keysStatus, {});
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 10);
      const data = keys.slice(offset, offset + limit).map((key) => ({
        object: "key",
        id: key.id,
        name: key.name,
        value: `${key.value.slice(0, 6)}…`,
        user_id: 7,
        expires: key.expires,
        created: 0,
        revoked: key.revoked,
      }));
      return json(200, {
        object: "list",
        total: keys.length,
        offset,
        limit,
        data,
      });
    }
    if (path === "/v1/keys" && method === "POST") {
      const status = createStatuses.shift() ?? 201;
      if (status !== 201) return json(status, { detail: "refused" });
      const expires =
        typeof body?.expires === "number" ? body.expires : 2_000_000_000;
      const value = addKey(expires, String(body?.name ?? ""));
      const created = keys.find((key) => key.value === value)!;
      return json(201, { object: "key", ...created, user_id: 7, created: 0 });
    }
    const revoke = /^\/v1\/keys\/(\d+)$/.exec(path);
    if (revoke && method === "DELETE") {
      const key = keys.find((entry) => entry.id === Number(revoke[1]));
      if (!key) return json(404, { detail: "not found" });
      key.revoked = true;
      return json(200, { object: "key", ...key, user_id: 7, created: 0 });
    }
    return json(404, { detail: "not found" });
  };

  return { origin, keys, requests, addKey, fetcher };
}
