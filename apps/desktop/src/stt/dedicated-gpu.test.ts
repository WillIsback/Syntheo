import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { beforeEach, expect, test, vi } from "vitest";

import { formatVram, pickDedicatedGpu, useDedicatedGpu } from "./dedicated-gpu";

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

const GiB = 1024 ** 3;

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return createElement(QueryClientProvider, { client }, children);
}

const hardware = (gpus: unknown[]) => ({
  status: "ok",
  data: { onBattery: null, logicalCores: 8, gpus },
});

beforeEach(() => vi.clearAllMocks());

test.each([
  [
    [{ name: "NVIDIA GeForce RTX 4070", vramBytes: 12 * GiB }],
    { name: "NVIDIA GeForce RTX 4070", vramBytes: 12 * GiB, sufficient: true },
  ],
  [
    [{ name: "AMD Radeon RX 7600", vramBytes: 8 * GiB }],
    { name: "AMD Radeon RX 7600", vramBytes: 8 * GiB, sufficient: true },
  ],
  [
    [{ name: "Intel(R) UHD Graphics", vramBytes: 128 * 1024 ** 2 }],
    {
      name: "Intel(R) UHD Graphics",
      vramBytes: 128 * 1024 ** 2,
      sufficient: false,
    },
  ],
  [
    [{ name: "NVIDIA", vramBytes: null }],
    { name: "NVIDIA", vramBytes: null, sufficient: false },
  ],
  [
    [
      { name: "Intel", vramBytes: 512 * 1024 ** 2 },
      { name: "RTX", vramBytes: 16 * GiB },
    ],
    { name: "RTX", vramBytes: 16 * GiB, sufficient: true },
  ],
  [[], { name: null, vramBytes: null, sufficient: false }],
])("pickDedicatedGpu %#", (gpus, expected) =>
  expect(pickDedicatedGpu(gpus)).toEqual(expected),
);

test("useDedicatedGpu lit le matériel sans lancer la sonde", async () => {
  mocks.readLocalHardware.mockResolvedValue(
    hardware([{ name: "RTX", vramBytes: 12 * GiB }]),
  );
  const { result } = renderHook(() => useDedicatedGpu(), { wrapper });
  await waitFor(() =>
    expect(result.current).toEqual({
      name: "RTX",
      vramBytes: 12 * GiB,
      sufficient: true,
      isLoading: false,
    }),
  );
  expect(mocks.probeLocalTranscription).not.toHaveBeenCalled();
});

test("erreur de lecture : pas de carte suffisante", async () => {
  mocks.readLocalHardware.mockResolvedValue({ status: "error", error: "x" });
  const { result } = renderHook(() => useDedicatedGpu(), { wrapper });
  await waitFor(() =>
    expect(result.current).toEqual({
      name: null,
      vramBytes: null,
      sufficient: false,
      isLoading: false,
    }),
  );
});

test("formatVram", () => {
  expect(formatVram(12 * GiB, "fr")).toBe("12 Go");
  expect(formatVram(12 * GiB, "en")).toBe("12 GB");
  expect(formatVram(12 * GiB, "fr-FR")).toBe("12 Go");
});
