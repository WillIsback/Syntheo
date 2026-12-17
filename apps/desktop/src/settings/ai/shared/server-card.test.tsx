import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { ServerFailureBanner, ServerStatusChip } from "./server-card";
import type { ServerFailure } from "./server-connection";

// Issue 786 : la pastille de la carte et la barre d'état partagent la même
// raison d'échec ; une route absente ou une erreur du serveur ne sont pas
// « injoignable ».
describe("ServerStatusChip", () => {
  afterEach(cleanup);

  it.each<[ServerFailure, string]>([
    [{ ok: false, reason: "unreachable" }, "Unreachable"],
    [{ ok: false, reason: "certificate" }, "Certificate not recognized"],
    [{ ok: false, reason: "unauthorized", status: 401 }, "Key refused"],
    [{ ok: false, reason: "invalid_url", message: "x" }, "Invalid address"],
    [{ ok: false, reason: "not_found", status: 404 }, "Route not found"],
    [{ ok: false, reason: "server_error", status: 503 }, "Server error"],
  ])("labels %o as %s", (failure, label) => {
    render(<ServerStatusChip state={{ status: "failed", failure }} />);
    expect(screen.getByRole("status").textContent).toBe(label);
  });
});

// Issue 945 : sans clé enregistrée, un refus dit que la clé manque ; « Clé
// refusée » seulement quand une clé a été envoyée.
describe("ServerStatusChip sans clé", () => {
  afterEach(cleanup);

  it("dit Key missing quand aucune clé n'a été envoyée", () => {
    render(
      <ServerStatusChip
        state={{
          status: "failed",
          failure: { ok: false, reason: "unauthorized", status: 401 },
        }}
        hasKey={false}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe("Key missing");
  });
});

// Story 10 : messages sans jargon, quota atteint (429) et service
// indisponible (503) dits clairement.
describe("ServerFailureBanner", () => {
  afterEach(cleanup);

  it.each<[ServerFailure, string]>([
    [
      { ok: false, reason: "rate_limited", status: 429 },
      "this key has reached its quota",
    ],
    [
      { ok: false, reason: "server_error", status: 503 },
      "The service is temporarily unavailable.",
    ],
    [
      { ok: false, reason: "unauthorized", status: 401 },
      "Check that you copied all of it",
    ],
    [
      { ok: false, reason: "server_error", status: 500 },
      "The server ran into a problem (error 500).",
    ],
    [{ ok: false, reason: "unreachable" }, "The server did not answer at"],
    // Issue 900 : un certificat refusé n'est pas un serveur éteint.
    [
      { ok: false, reason: "certificate" },
      "This computer does not recognize this server's certificate. The IT department must install its certificate authority on this computer.",
    ],
  ])("bandeau %o", (failure, text) => {
    render(
      <ServerFailureBanner
        kind="llm"
        failure={failure}
        baseUrl="https://ia.example.org/v1"
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(text);
  });

  it("route absente : synthèse et transcription", () => {
    const failure: ServerFailure = {
      ok: false,
      reason: "not_found",
      status: 404,
    };
    const { unmount } = render(
      <ServerFailureBanner
        kind="llm"
        failure={failure}
        baseUrl="https://ia.example.org/v1"
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "not as a summary server",
    );
    unmount();
    render(
      <ServerFailureBanner
        kind="stt"
        failure={failure}
        baseUrl="https://ia.example.org/v1"
      />,
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "not as a transcription server",
    );
  });

  it("aucun jargon dans le bandeau", () => {
    const failures: ServerFailure[] = [
      { ok: false, reason: "unreachable" },
      { ok: false, reason: "not_found", status: 404 },
      { ok: false, reason: "server_error", status: 500 },
      { ok: false, reason: "unauthorized", status: 401 },
      { ok: false, reason: "rate_limited", status: 429 },
    ];
    for (const kind of ["llm", "stt"] as const) {
      for (const failure of failures) {
        const { unmount } = render(
          <ServerFailureBanner
            kind={kind}
            failure={failure}
            baseUrl="https://ia.example.org/v1"
          />,
        );
        expect(screen.getByRole("alert").textContent).not.toMatch(
          /VPN|Tailscale|HTTP|API|\/v1|OpenAI|NeMo/,
        );
        unmount();
      }
    }
  });

  it("pastille Quota atteint", () => {
    render(
      <ServerStatusChip
        state={{
          status: "failed",
          failure: { ok: false, reason: "rate_limited", status: 429 },
        }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Quota reached");
  });
});
