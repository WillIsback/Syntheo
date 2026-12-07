import { expect, it, vi } from "vitest";

import type { Probe, Refusal } from "@syntheo/plugin-transcription";

import {
  composeInstallProgress,
  decideSwitchAfterInstall,
  ineligibleReasonOf,
  installEntryOf,
  shouldAutoRemeasure,
} from "./on-device-install-logic";

vi.mock("@syntheo/plugin-transcription", () => ({ commands: {} }));

const GB = 1_066_000_000;

it("composes one progress from the three steps", () => {
  expect(composeInstallProgress({ phase: "checking" })).toBe(0);
  expect(
    composeInstallProgress({
      phase: "downloading",
      download: { doneBytes: 0, totalBytes: GB },
    }),
  ).toBeCloseTo(0.05);
  expect(
    composeInstallProgress({
      phase: "downloading",
      download: { doneBytes: GB / 2, totalBytes: GB },
    }),
  ).toBeCloseTo(0.4);
  expect(
    composeInstallProgress({
      phase: "downloading",
      download: { doneBytes: 0, totalBytes: 0 },
    }),
  ).toBeCloseTo(0.05);
  expect(
    composeInstallProgress({ phase: "tuning", measuring: null }),
  ).toBeCloseTo(0.75);
  expect(
    composeInstallProgress({
      phase: "tuning",
      measuring: { current: 3, total: 4 },
    }),
  ).toBeCloseTo(0.875);
  expect(composeInstallProgress({ phase: "ready" })).toBe(1);
  for (const phase of ["idle", "ineligible", "failed"] as const) {
    expect(composeInstallProgress({ phase })).toBe(0);
  }
});

it("keeps the progress within 0 and 1", () => {
  expect(
    composeInstallProgress({
      phase: "downloading",
      download: { doneBytes: 2 * GB, totalBytes: GB },
    }),
  ).toBeCloseTo(0.75);
  expect(
    composeInstallProgress({
      phase: "tuning",
      measuring: { current: 9, total: 4 },
    }),
  ).toBe(1);
});

it("turns the switch on by itself only without a server", () => {
  expect(
    decideSwitchAfterInstall({
      profile: "two_streams",
      serverConfigured: false,
      alreadyOn: false,
    }),
  ).toBe("turn_on");
  expect(
    decideSwitchAfterInstall({
      profile: "two_streams",
      serverConfigured: true,
      alreadyOn: false,
    }),
  ).toBe("offer");
  expect(
    decideSwitchAfterInstall({
      profile: "one_stream",
      serverConfigured: true,
      alreadyOn: true,
    }),
  ).toBe("keep");
  expect(
    decideSwitchAfterInstall({
      profile: null,
      serverConfigured: false,
      alreadyOn: true,
    }),
  ).toBe("turn_off");
  expect(
    decideSwitchAfterInstall({
      profile: null,
      serverConfigured: false,
      alreadyOn: false,
    }),
  ).toBe("keep");
});

it("deduces where to resume from the state, without stored step", () => {
  const base = { allowed: true, companion: true, downloadable: true } as const;
  expect(
    installEntryOf({
      status: {
        ...base,
        allowed: false,
        models: { kind: "missing", totalBytes: GB },
      },
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("unavailable");
  expect(
    installEntryOf({
      status: {
        ...base,
        companion: false,
        models: { kind: "missing", totalBytes: GB },
      },
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("unavailable");
  expect(
    installEntryOf({
      status: null,
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("unavailable");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "missing", totalBytes: GB } },
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("install");
  expect(
    installEntryOf({
      status: {
        ...base,
        models: {
          kind: "partial",
          presentBytes: 10,
          totalBytes: GB,
          resumable: true,
        },
      },
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("resume");
  expect(
    installEntryOf({
      status: {
        ...base,
        models: {
          kind: "partial",
          presentBytes: 10,
          totalBytes: GB,
          resumable: false,
        },
      },
      commissioning: null,
      onDeviceChosen: true,
    }),
  ).toBe("update");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "installed", totalBytes: GB } },
      commissioning: null,
      onDeviceChosen: false,
    }),
  ).toBe("resume");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "installed", totalBytes: GB } },
      commissioning: null,
      onDeviceChosen: true,
    }),
  ).toBe("remeasure");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "installed", totalBytes: GB } },
      commissioning: {
        profile: null,
        measures: [{ error: "execution_blocked" } as never],
        measuredAt: 1,
      },
      onDeviceChosen: true,
    }),
  ).toBe("blocked");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "installed", totalBytes: GB } },
      commissioning: { profile: null, measures: [], measuredAt: 1 },
      onDeviceChosen: false,
    }),
  ).toBe("too_slow");
  expect(
    installEntryOf({
      status: { ...base, models: { kind: "installed", totalBytes: GB } },
      commissioning: { profile: "two_streams", measures: [], measuredAt: 1 },
      onDeviceChosen: true,
    }),
  ).toBe("ready");
});

it("says disk or power instead of « not powerful » when that is the cause", () => {
  const refuse = (reasons: Refusal[], powerAdvice = false) =>
    ({ verdict: { kind: "refuse", reasons }, powerAdvice }) as Probe;
  expect(
    ineligibleReasonOf({
      probe: refuse(["not_enough_disk"]),
      commissioning: null,
    }),
  ).toBe("disk");
  expect(
    ineligibleReasonOf({
      probe: refuse(["disk_unknown"]),
      commissioning: null,
    }),
  ).toBe("disk");
  expect(
    ineligibleReasonOf({
      probe: refuse(["too_slow"], true),
      commissioning: null,
    }),
  ).toBe("power");
  expect(
    ineligibleReasonOf({
      probe: refuse(["no_avx2", "not_enough_disk"]),
      commissioning: null,
    }),
  ).toBe("not_powerful");
  expect(
    ineligibleReasonOf({
      probe: null,
      commissioning: { profile: null, measures: [], measuredAt: 1 },
    }),
  ).toBe("not_powerful");
});

it("is eligible when nothing refuses", () => {
  expect(
    ineligibleReasonOf({
      probe: {
        verdict: { kind: "propose", profile: "two_streams" },
        powerAdvice: false,
      } as Probe,
      commissioning: { profile: "two_streams", measures: [], measuredAt: 1 },
    }),
  ).toBeNull();
  expect(ineligibleReasonOf({ probe: null, commissioning: null })).toBeNull();
});

it("re-measures by itself only on mains power and outside a recording", () => {
  const ok = {
    entry: "remeasure",
    phase: "idle",
    capturing: false,
    onBattery: false,
    alreadyTried: false,
  } as const;
  expect(shouldAutoRemeasure(ok)).toBe(true);
  expect(shouldAutoRemeasure({ ...ok, onBattery: null })).toBe(true);
  expect(shouldAutoRemeasure({ ...ok, onBattery: true })).toBe(false);
  expect(shouldAutoRemeasure({ ...ok, capturing: true })).toBe(false);
  expect(shouldAutoRemeasure({ ...ok, alreadyTried: true })).toBe(false);
  expect(shouldAutoRemeasure({ ...ok, entry: "update" })).toBe(false);
  expect(shouldAutoRemeasure({ ...ok, entry: "resume" })).toBe(false);
  expect(shouldAutoRemeasure({ ...ok, phase: "tuning" })).toBe(false);
});
