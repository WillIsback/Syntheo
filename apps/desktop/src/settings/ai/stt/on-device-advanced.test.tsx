import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { OnDeviceStatus, Probe } from "@syntheo/plugin-transcription";

import { OnDeviceAdvanced } from "./on-device-advanced";

// « Avancé » de « Sur ce poste » (0.9.0) : le détail technique sorti de la
// carte (raisons de refus, modèles, dossier, mesure, refus de lancement).

const GB = 1_066_000_000;
const installed = { kind: "installed", totalBytes: GB } as const;

const mocks = vi.hoisted(() => ({
  status: null as unknown as OnDeviceStatus,
  commissioning: null as unknown,
  outcome: { probe: null, profile: null, switchDecision: null } as Record<
    string,
    unknown
  >,
  startOnDeviceInstall: vi.fn(),
  remeasureOnDevice: vi.fn(),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    onDeviceStatus: async () => ({ status: "ok", data: mocks.status }),
    onDeviceCommissioning: async () => ({
      status: "ok",
      data: mocks.commissioning,
    }),
  },
}));
vi.mock("~/stt/on-device-install", () => ({
  useOnDeviceInstallDetail: () => ({
    download: null,
    measuring: null,
    outcome: mocks.outcome,
  }),
  startOnDeviceInstall: mocks.startOnDeviceInstall,
  remeasureOnDevice: mocks.remeasureOnDevice,
}));

const probe = (verdict: Probe["verdict"], powerAdvice = false) =>
  ({ verdict, powerAdvice }) as Probe;

function setup(node: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {node}
    </QueryClientProvider>,
  );
}

function setOutcome(patch: Record<string, unknown>) {
  mocks.outcome = { ...mocks.outcome, ...patch };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.status = {
    allowed: true,
    companion: true,
    models: { kind: "missing", totalBytes: GB },
    downloadable: true,
  };
  mocks.commissioning = {
    profile: "two_streams_diarized",
    measures: [],
    measuredAt: 1,
  };
  mocks.outcome = { probe: null, profile: null, switchDecision: null };
});

afterEach(cleanup);

it("gives the technical refusal reasons after an ineligible check", async () => {
  setOutcome({
    probe: probe({ kind: "refuse", reasons: ["no_avx2", "not_enough_memory"] }),
  });
  setup(<OnDeviceAdvanced />);
  expect(
    await screen.findByText(
      /the processor lacks AVX2 instructions, not enough free memory \(1.5 GB needed\)/,
    ),
  ).toBeTruthy();
});

it("gives the power advice the check returned", async () => {
  setOutcome({ probe: probe({ kind: "refuse", reasons: ["too_slow"] }, true) });
  setup(<OnDeviceAdvanced />);
  expect(
    await screen.findByText(/plug it in or switch to performance mode/),
  ).toBeTruthy();
});

it("installs from a folder through the same installation", async () => {
  setup(<OnDeviceAdvanced />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Install from a folder…" }),
  );
  expect(mocks.startOnDeviceInstall).toHaveBeenCalledWith({ source: "folder" });
});

it("shows the measured profile and measures again on demand", async () => {
  mocks.status = { ...mocks.status, models: installed };
  setup(<OnDeviceAdvanced />);
  expect(
    await screen.findByText(
      "Measured: microphone and system audio, with speakers.",
    ),
  ).toBeTruthy();
  expect(screen.getByText("Models installed (1.1 GB).")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Install from a folder…" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Measure again" }));
  expect(mocks.remeasureOnDevice).toHaveBeenCalledTimes(1);
});

it("names the launch refusal recorded by the last measurement", async () => {
  mocks.status = { ...mocks.status, models: installed };
  mocks.commissioning = {
    profile: null,
    measures: [{ error: "execution_blocked" }],
    measuredAt: 1,
  };
  setup(<OnDeviceAdvanced />);
  await waitFor(() =>
    expect(
      screen.getByTestId("on-device-advanced-measure").textContent,
    ).toMatch(/does not allow the transcription program to run/),
  );
});

it("says an interrupted download will resume", async () => {
  mocks.status = {
    ...mocks.status,
    models: {
      kind: "partial",
      presentBytes: 500_000_000,
      totalBytes: GB,
      resumable: true,
    },
  };
  setup(<OnDeviceAdvanced />);
  expect(
    await screen.findByText(/Download interrupted: 500 MB of 1.1 GB/),
  ).toBeTruthy();
});
