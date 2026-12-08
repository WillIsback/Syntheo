import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OnDeviceStatus } from "@syntheo/plugin-transcription";

import { OnDevicePolicyNotice } from "./on-device-policy-notice";

const mocks = vi.hoisted(() => ({
  status: null as unknown as OnDeviceStatus,
  config: { stt_on_device: false } as Record<string, unknown>,
  setSettings: vi.fn(),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    onDeviceStatus: async () => ({ status: "ok", data: mocks.status }),
  },
}));
vi.mock("~/settings/queries", () => ({
  useSetSettingValues: () => mocks.setSettings,
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => mocks.config,
}));

function setup() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <OnDevicePolicyNotice />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status = {
    allowed: true,
    companion: true,
    models: { kind: "missing", totalBytes: 1_066_000_000 },
    downloadable: true,
  };
});

afterEach(cleanup);

// Constat 5 : source choisie mais interdite : éteinte, et la personne est
// prévenue.
describe("OnDevicePolicyNotice", () => {
  it("unticks the source visibly when the organization forbids it", async () => {
    mocks.status = { ...mocks.status, allowed: false };
    mocks.config = { stt_on_device: true };
    setup();
    expect(
      (await screen.findByTestId("on-device-policy-notice")).textContent,
    ).toMatch(/disabled by your administrator/);
    expect(mocks.setSettings).toHaveBeenCalledWith({ stt_on_device: false });
  });

  it("stays silent otherwise", async () => {
    mocks.config = { stt_on_device: true };
    setup();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByTestId("on-device-policy-notice")).toBeNull();
  });
});
