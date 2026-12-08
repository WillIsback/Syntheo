import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import {
  resetOnDeviceInstallForTests,
  useOnDeviceInstall,
  useOnDeviceInstallDetail,
} from "./on-device-install";

const GB = 1_066_000_000;
const installed = { kind: "installed", totalBytes: GB } as const;
const missing = { kind: "missing", totalBytes: GB } as const;

const mocks = vi.hoisted(() => ({
  status: null as unknown as Record<string, unknown>,
  probeResult: null as unknown,
  probe: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  commission: vi.fn(),
  cancelInstall: vi.fn(),
  cancelCommission: vi.fn(),
  installProgress: null as unknown,
  progress: null as unknown,
  setSettingValues: vi.fn(),
  stored: {} as Record<string, unknown>,
  serverConfigured: false,
  statusGate: null as Promise<void> | null,
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    onDeviceStatus: async () => {
      if (mocks.statusGate) await mocks.statusGate;
      return { status: "ok", data: mocks.status };
    },
    probeLocalTranscription: mocks.probe,
    onDeviceDownloadModels: mocks.download,
    onDeviceInstallModels: mocks.install,
    onDeviceCommission: mocks.commission,
    onDeviceCancelInstall: mocks.cancelInstall,
    onDeviceCancelCommission: mocks.cancelCommission,
    onDeviceInstallProgress: async () => ({
      status: "ok",
      data: mocks.installProgress,
    }),
    onDeviceCommissionProgress: async () => ({
      status: "ok",
      data: mocks.progress,
    }),
  },
}));

vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
  getStoredSettingValues: async () => ({
    values: mocks.stored,
    hasValues: new Set(Object.keys(mocks.stored)),
  }),
}));

vi.mock("~/stt/usable-transcription", () => ({
  useUsableTranscription: () => ({ serverConfigured: mocks.serverConfigured }),
}));

const probe = (verdict: unknown) => ({ verdict, powerAdvice: false });

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return createElement(QueryClientProvider, { client }, children);
}

function renderInstall({ serverConfigured = false } = {}) {
  mocks.serverConfigured = serverConfigured;
  return renderHook(() => useOnDeviceInstall(), { wrapper });
}

function detail() {
  return renderHook(() => useOnDeviceInstallDetail(), { wrapper }).result
    .current;
}

beforeEach(() => {
  resetOnDeviceInstallForTests();
  vi.clearAllMocks();
  mocks.status = {
    allowed: true,
    companion: true,
    downloadable: true,
    models: missing,
  };
  mocks.probeResult = probe({ kind: "propose", profile: "two_streams" });
  mocks.probe.mockImplementation(async () => ({
    status: "ok",
    data: mocks.probeResult,
  }));
  mocks.download.mockImplementation(async () => {
    mocks.status = { ...mocks.status, models: installed };
    return { status: "ok", data: installed };
  });
  mocks.install.mockResolvedValue({ status: "ok", data: installed });
  mocks.commission.mockResolvedValue({
    status: "ok",
    data: { profile: "two_streams", measures: [], measuredAt: 2 },
  });
  mocks.cancelInstall.mockResolvedValue({ status: "ok", data: null });
  mocks.cancelCommission.mockResolvedValue({ status: "ok", data: null });
  mocks.setSettingValues.mockResolvedValue(undefined);
  mocks.stored = {};
  mocks.installProgress = null;
  mocks.progress = null;
  mocks.statusGate = null;
});

it("checks, downloads then tunes, and turns the switch on without a server", async () => {
  const { result } = renderInstall({ serverConfigured: false });
  await act(() => result.current.start());
  expect(mocks.probe).toHaveBeenCalledTimes(1);
  expect(mocks.download).toHaveBeenCalledTimes(1);
  expect(mocks.commission).toHaveBeenCalledTimes(1);
  expect(result.current.phase).toBe("ready");
  expect(result.current.progress).toBe(1);
  expect(mocks.setSettingValues).toHaveBeenCalledWith({ stt_on_device: true });
});

it("offers instead of switching when a server is already configured", async () => {
  const { result } = renderInstall({ serverConfigured: true });
  await act(() => result.current.start());
  expect(mocks.setSettingValues).not.toHaveBeenCalledWith({
    stt_on_device: true,
  });
  expect(detail().outcome.switchDecision).toBe("offer");
});

it("stops at ineligible without downloading anything", async () => {
  mocks.probeResult = probe({ kind: "refuse", reasons: ["no_avx2"] });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(result.current.phase).toBe("ineligible");
  expect(mocks.download).not.toHaveBeenCalled();
  expect(detail().outcome.probe).toEqual(mocks.probeResult);
});

it("fails with the step when the check is interrupted by a recording", async () => {
  mocks.probeResult = probe({ kind: "interrupted" });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(result.current.phase).toBe("failed");
  expect(result.current.error).toEqual({
    step: "checking",
    code: "interrupted",
  });
});

it("skips the download when the models are already installed", async () => {
  mocks.status = { ...mocks.status, models: installed };
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.commission).toHaveBeenCalledTimes(1);
});

it("finishes and switches on even after the card is unmounted", async () => {
  const gate = deferred();
  mocks.commission.mockReturnValue(
    gate.promise.then(() => ({
      status: "ok",
      data: { profile: "two_streams", measures: [], measuredAt: 2 },
    })),
  );
  const { result, unmount } = renderInstall({ serverConfigured: false });
  const run = result.current.start();
  await waitFor(() => expect(mocks.commission).toHaveBeenCalled());
  unmount();
  gate.resolve();
  await run;
  expect(mocks.setSettingValues).toHaveBeenCalledWith({ stt_on_device: true });
});

it("cancels the download through the install command and goes back to idle", async () => {
  const gate = deferred<{ status: string; error: string }>();
  mocks.download.mockReturnValue(gate.promise);
  const { result } = renderInstall();
  let run!: Promise<void>;
  act(() => {
    run = result.current.start();
  });
  await waitFor(() => expect(result.current.phase).toBe("downloading"));
  await act(() => result.current.cancel());
  expect(mocks.cancelInstall).toHaveBeenCalledTimes(1);
  gate.resolve({ status: "error", error: "cancelled" });
  await act(() => run);
  expect(result.current.phase).toBe("idle");
  expect(result.current.error).toBeNull();
  expect(mocks.commission).not.toHaveBeenCalled();
});

it("cancels the tuning through the new command and leaves the switch alone", async () => {
  mocks.status = { ...mocks.status, models: installed };
  const gate = deferred<{ status: string; error: string }>();
  mocks.commission.mockReturnValue(gate.promise);
  const { result } = renderInstall();
  let run!: Promise<void>;
  act(() => {
    run = result.current.start();
  });
  await waitFor(() => expect(result.current.phase).toBe("tuning"));
  await act(() => result.current.cancel());
  expect(mocks.cancelCommission).toHaveBeenCalledTimes(1);
  gate.resolve({ status: "error", error: "cancelled" });
  await act(() => run);
  expect(result.current.phase).toBe("idle");
  expect(result.current.error).toBeNull();
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
});

it("a measurement without profile ends ineligible and turns a lit switch off", async () => {
  mocks.status = { ...mocks.status, models: installed };
  mocks.stored = { stt_on_device: true };
  mocks.commission.mockResolvedValue({
    status: "ok",
    data: { profile: null, measures: [], measuredAt: 2 },
  });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(result.current.phase).toBe("ineligible");
  expect(mocks.setSettingValues).toHaveBeenCalledWith({
    stt_on_device: false,
  });
});

it("fails the tuning on a launch refusal, with its code", async () => {
  mocks.status = { ...mocks.status, models: installed };
  mocks.commission.mockResolvedValue({
    status: "ok",
    data: {
      profile: null,
      measures: [{ error: "execution_blocked" }],
      measuredAt: 2,
    },
  });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(result.current.phase).toBe("failed");
  expect(result.current.error).toEqual({
    step: "tuning",
    code: "execution_blocked",
  });
});

it("reports the download error with its step and leftover", async () => {
  mocks.download.mockImplementation(async () => {
    mocks.status = {
      ...mocks.status,
      models: {
        kind: "partial",
        presentBytes: 10,
        totalBytes: GB,
        resumable: true,
      },
    };
    return { status: "error", error: "network" };
  });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(result.current.phase).toBe("failed");
  expect(result.current.error).toEqual({
    step: "downloading",
    code: "network",
    leftover: "partial",
  });
});

it("installs from a folder when nothing is downloadable, and a dismissed picker goes back to idle", async () => {
  mocks.status = { ...mocks.status, downloadable: false };
  mocks.install.mockResolvedValue({ status: "ok", data: null });
  const { result } = renderInstall();
  await act(() => result.current.start());
  expect(mocks.install).toHaveBeenCalledTimes(1);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(result.current.phase).toBe("idle");
  expect(mocks.commission).not.toHaveBeenCalled();
});

it("ignores a second start while one is running", async () => {
  const gate = deferred<{ status: string; data: unknown }>();
  mocks.probe.mockReturnValue(gate.promise);
  const { result } = renderInstall();
  let first!: Promise<void>;
  act(() => {
    first = result.current.start();
  });
  await act(() => result.current.start());
  gate.resolve({ status: "ok", data: mocks.probeResult });
  await act(() => first);
  expect(mocks.probe).toHaveBeenCalledTimes(1);
});

it("ignores the verdict of a check cancelled while running", async () => {
  const gate = deferred<{ status: string; data: unknown }>();
  mocks.probe.mockReturnValue(gate.promise);
  const { result } = renderInstall();
  let run!: Promise<void>;
  act(() => {
    run = result.current.start();
  });
  await waitFor(() => expect(result.current.phase).toBe("checking"));
  await act(() => result.current.cancel());
  gate.resolve({ status: "ok", data: mocks.probeResult });
  await act(() => run);
  expect(result.current.phase).toBe("idle");
  expect(mocks.download).not.toHaveBeenCalled();
});

it("a cancel between the check and the download stops before downloading", async () => {
  const gate = deferred();
  mocks.statusGate = gate.promise;
  const { result } = renderInstall({ serverConfigured: false });
  let run!: Promise<void>;
  act(() => {
    run = result.current.start();
  });
  await waitFor(() => expect(mocks.probe).toHaveBeenCalled());
  await act(() => result.current.cancel());
  gate.resolve();
  await act(() => run);
  expect(mocks.download).not.toHaveBeenCalled();
  expect(mocks.commission).not.toHaveBeenCalled();
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
  expect(result.current.phase).toBe("idle");
});

it("a cancel before the tuning starts leaves the switch alone", async () => {
  mocks.status = { ...mocks.status, models: installed };
  const gate = deferred();
  mocks.statusGate = gate.promise;
  const { result } = renderInstall({ serverConfigured: false });
  let run!: Promise<void>;
  act(() => {
    run = result.current.start();
  });
  await waitFor(() => expect(mocks.probe).toHaveBeenCalled());
  await act(() => result.current.cancel());
  gate.resolve();
  await act(() => run);
  expect(mocks.commission).not.toHaveBeenCalled();
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
  expect(result.current.phase).toBe("idle");
});
