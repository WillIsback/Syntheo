import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Hardware } from "@syntheo/plugin-transcription";

import { loadLocalHardware, onBatteryOf } from "./local-hardware";

const mocks = vi.hoisted(() => ({
  readLocalHardware: vi.fn(),
  probeLocalTranscription: vi.fn(),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    readLocalHardware: mocks.readLocalHardware,
    probeLocalTranscription: mocks.probeLocalTranscription,
  },
}));

const hw: Hardware = {
  avx2: true,
  physicalCores: 8,
  logicalCores: 16,
  totalMemoryBytes: 32 * 1024 ** 3,
  availableMemoryBytes: 16 * 1024 ** 3,
  freeDiskBytes: 100 * 1024 ** 3,
  powerPlan: "balanced",
  onBattery: null,
  gpus: [],
};

beforeEach(() => {
  mocks.readLocalHardware.mockReset();
  mocks.probeLocalTranscription.mockReset();
});

describe("matériel du poste", () => {
  it("reads battery state without the micro-benchmark", async () => {
    mocks.readLocalHardware.mockResolvedValue({
      status: "ok",
      data: { ...hw, onBattery: false },
    });
    expect(onBatteryOf(await loadLocalHardware())).toBe(false);
    expect(mocks.probeLocalTranscription).not.toHaveBeenCalled();
  });

  it("treats a desktop without battery as plugged in (null)", () => {
    expect(onBatteryOf({ ...hw, onBattery: null })).toBeNull();
    expect(onBatteryOf(undefined)).toBeNull();
  });

  it("says on battery when the hardware reports it", () => {
    expect(onBatteryOf({ ...hw, onBattery: true })).toBe(true);
  });

  it("throws the command error", async () => {
    mocks.readLocalHardware.mockResolvedValue({ status: "error", error: "x" });
    await expect(loadLocalHardware()).rejects.toThrow("x");
  });
});
