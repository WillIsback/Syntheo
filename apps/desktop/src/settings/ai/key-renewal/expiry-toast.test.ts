import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { createKeyExpiryToast } from "./expiry-toast";

beforeAll(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
});

const expires = Date.UTC(2026, 11, 18, 12) / 1000;

describe("bandeau d'échéance de la clé", () => {
  it("is absent while renewal works", () => {
    expect(createKeyExpiryToast(null, "en", { onOpen: vi.fn() })).toBeNull();
  });

  it("gives the date and opens the settings of the server concerned", () => {
    const onOpen = vi.fn();
    const toast = createKeyExpiryToast({ type: "stt", expires }, "en", {
      onOpen,
    });
    expect(toast?.id).toBe("server-key-expiring-stt");
    expect(String(toast?.description)).toBe(
      "Your server key expires on December 18, 2026.",
    );
    expect(String(toast?.description)).not.toMatch(/albert/i);
    void toast?.primaryAction?.onClick();
    expect(onOpen).toHaveBeenCalledWith("stt");
  });
});
