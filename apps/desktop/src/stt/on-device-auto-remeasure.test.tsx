import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  OnDeviceAutoRemeasure,
  resetAutoRemeasureForTests,
} from "./on-device-auto-remeasure";
import { resetOnDeviceInstallForTests } from "./on-device-install";

// Nouvelle mesure d'office après une mise à jour (spec 5.7) : seulement sur
// secteur ou poste fixe, hors écoute, une fois par lancement, sans jamais
// vérifier ni télécharger.

const GB = 1_066_000_000;
const installed = { kind: "installed", totalBytes: GB } as const;

const mocks = vi.hoisted(() => ({
  status: null as unknown,
  commissioning: null as unknown,
  config: {} as Record<string, unknown>,
  onBattery: false as boolean | null,
  capture: "inactive",
  readLocalHardware: vi.fn(),
  commission: vi.fn(),
  probe: vi.fn(),
  download: vi.fn(),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    onDeviceStatus: async () => ({ status: "ok", data: mocks.status }),
    onDeviceCommissioning: async () => ({
      status: "ok",
      data: mocks.commissioning,
    }),
    readLocalHardware: mocks.readLocalHardware,
    getCaptureState: async () => ({ status: "ok", data: mocks.capture }),
    onDeviceCommission: mocks.commission,
    onDeviceCommissionProgress: async () => ({ status: "ok", data: null }),
    probeLocalTranscription: mocks.probe,
    onDeviceDownloadModels: mocks.download,
  },
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => mocks.config,
}));
vi.mock("~/settings/queries", () => ({
  setSettingValues: vi.fn(async () => undefined),
  getStoredSettingValues: async () => ({
    values: mocks.config,
    hasValues: new Set(),
  }),
}));
vi.mock("~/stt/usable-transcription", () => ({
  useUsableTranscription: () => ({ serverConfigured: false }),
}));

let client = new QueryClient();

function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function remeasureContext(input: {
  sttOnDevice: boolean;
  models: unknown;
  commissioning: unknown;
  onBattery: boolean | null;
  capture: string;
}) {
  mocks.config = { stt_on_device: input.sttOnDevice };
  mocks.status = {
    allowed: true,
    companion: true,
    downloadable: true,
    models: input.models,
  };
  mocks.commissioning = input.commissioning;
  mocks.onBattery = input.onBattery;
  mocks.capture = input.capture;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  client = new QueryClient();
  vi.clearAllMocks();
  resetAutoRemeasureForTests();
  resetOnDeviceInstallForTests();
  mocks.readLocalHardware.mockImplementation(async () => ({
    status: "ok",
    data: { onBattery: mocks.onBattery, gpus: [] },
  }));
  mocks.commission.mockResolvedValue({
    status: "ok",
    data: { profile: "two_streams", measures: [], measuredAt: 2 },
  });
});

afterEach(cleanup);

it("tunes again by itself after an update, on mains power, outside a recording", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: installed,
    commissioning: null,
    onBattery: false,
    capture: "inactive",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await waitFor(() => expect(mocks.commission).toHaveBeenCalledTimes(1));
  expect(mocks.probe).not.toHaveBeenCalled();
  expect(mocks.download).not.toHaveBeenCalled();
});

it("tunes again on a desktop without battery", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: installed,
    commissioning: null,
    onBattery: null,
    capture: "inactive",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await waitFor(() => expect(mocks.commission).toHaveBeenCalledTimes(1));
});

it("waits on battery", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: installed,
    commissioning: null,
    onBattery: true,
    capture: "inactive",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await waitFor(() => expect(mocks.readLocalHardware).toHaveBeenCalled());
  await settle();
  expect(mocks.commission).not.toHaveBeenCalled();
});

it("waits during a recording", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: installed,
    commissioning: null,
    onBattery: false,
    capture: "active",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await waitFor(() => expect(mocks.readLocalHardware).toHaveBeenCalled());
  await settle();
  expect(mocks.commission).not.toHaveBeenCalled();
});

it("never downloads new models by itself", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: {
      kind: "partial",
      presentBytes: 10,
      totalBytes: GB,
      resumable: false,
    },
    commissioning: null,
    onBattery: false,
    capture: "inactive",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await settle();
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.commission).not.toHaveBeenCalled();
  expect(mocks.readLocalHardware).not.toHaveBeenCalled();
});

it("tries only once per launch", async () => {
  remeasureContext({
    sttOnDevice: true,
    models: installed,
    commissioning: null,
    onBattery: false,
    capture: "inactive",
  });
  mocks.commission.mockResolvedValue({ status: "error", error: "io" });
  const { rerender } = render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await waitFor(() => expect(mocks.commission).toHaveBeenCalledTimes(1));
  rerender(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  rerender(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await settle();
  expect(mocks.commission).toHaveBeenCalledTimes(1);
});

it("does nothing when the switch is off", async () => {
  remeasureContext({
    sttOnDevice: false,
    models: installed,
    commissioning: null,
    onBattery: false,
    capture: "inactive",
  });
  render(
    <Providers>
      <OnDeviceAutoRemeasure />
    </Providers>,
  );
  await settle();
  expect(mocks.readLocalHardware).not.toHaveBeenCalled();
  expect(mocks.commission).not.toHaveBeenCalled();
});
