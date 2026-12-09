import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OnDeviceStatus, Probe } from "@syntheo/plugin-transcription";

// Carte « Sur ce poste » (0.9.0) : un bouton, trois étapes, un interrupteur.
// L'orchestrateur de l'installation (stt/on-device-install, testé à part)
// est simulé ici : la carte choisit sa vue selon sa phase et l'état du
// module.

const mocks = vi.hoisted(() => ({
  status: null as unknown as OnDeviceStatus,
  config: { stt_on_device: false } as Record<string, unknown>,
  setSettings: vi.fn(),
  remove: vi.fn(),
  commissioning: null as unknown,
  serverConfigured: false,
  install: {
    phase: "idle" as string,
    progress: 0,
    error: null as unknown,
    cancel: vi.fn(),
  },
  detail: {
    download: null as unknown,
    measuring: null,
    outcome: { probe: null, profile: null, switchDecision: null } as Record<
      string,
      unknown
    >,
  },
  startOnDeviceInstall: vi.fn(),
  remeasureOnDevice: vi.fn(),
  acceptOnDeviceOffer: vi.fn(),
  dismissOnDeviceOffer: vi.fn(),
}));

vi.mock("@syntheo/plugin-transcription", () => ({
  commands: {
    onDeviceStatus: async () => ({ status: "ok", data: mocks.status }),
    onDeviceRemoveModels: mocks.remove,
    onDeviceCommissioning: async () => ({
      status: "ok",
      data: mocks.commissioning,
    }),
  },
}));
vi.mock("~/settings/queries", () => ({
  useSetSettingValues: () => mocks.setSettings,
}));
vi.mock("~/shared/config", () => ({
  useConfigValues: () => mocks.config,
}));
vi.mock("~/stt/usable-transcription", () => ({
  useUsableTranscription: () => ({ serverConfigured: mocks.serverConfigured }),
}));
vi.mock("~/stt/on-device-install", () => ({
  useOnDeviceInstall: () => mocks.install,
  useOnDeviceInstallDetail: () => mocks.detail,
  startOnDeviceInstall: mocks.startOnDeviceInstall,
  remeasureOnDevice: mocks.remeasureOnDevice,
  acceptOnDeviceOffer: mocks.acceptOnDeviceOffer,
  dismissOnDeviceOffer: mocks.dismissOnDeviceOffer,
}));

import { OnDeviceCard } from "./on-device-card";

const GB = 1_066_000_000;
const installed = { kind: "installed", totalBytes: GB } as const;

function setup() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <OnDeviceCard />
    </QueryClientProvider>,
  );
}

function forcePhase(phase: string) {
  mocks.install.phase = phase;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config = { stt_on_device: false };
  mocks.serverConfigured = false;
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
  mocks.remove.mockResolvedValue({ status: "ok", data: null });
  mocks.install.phase = "idle";
  mocks.install.progress = 0;
  mocks.install.error = null;
  mocks.detail.download = null;
  mocks.detail.outcome = { probe: null, profile: null, switchDecision: null };
});

afterEach(cleanup);

describe("OnDeviceCard", () => {
  it("is hidden when the organization forbids the module", async () => {
    mocks.status = { ...mocks.status, allowed: false };
    const { container } = setup();
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });

  // Issue 683 : sans programme compagnon dans cette version, rien à
  // installer.
  it("offers nothing to install without the companion program", async () => {
    mocks.status = { ...mocks.status, companion: false };
    setup();
    await screen.findByText(/does not include transcription on this computer/);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a single install button and none of the technical buttons", async () => {
    setup();
    await screen.findByRole("button", { name: "Install on this computer" });
    expect(
      screen.getByText("About 1.1 GB to download, a few minutes."),
    ).toBeTruthy();
    for (const old of [
      "Test this computer",
      "Remove the models",
      "Measure this computer",
      "Install from a folder…",
    ]) {
      expect(screen.queryByText(old)).toBeNull();
    }
    expect(screen.queryByText(/Download the models/)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      document.querySelector("[data-setting-id='stt-on-device-module']"),
    ).not.toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Install on this computer" }),
    );
    expect(mocks.startOnDeviceInstall).toHaveBeenCalledTimes(1);
  });

  it("shows the three named steps and one cancel button while installing", async () => {
    mocks.detail.download = { doneBytes: 533_000_000, totalBytes: GB };
    mocks.install.progress = 0.4;
    forcePhase("downloading");
    setup();
    expect(
      await screen.findByText("Check that this computer is suitable"),
    ).toBeTruthy();
    expect(
      screen.getByText("Download the transcription (533 MB of 1.1 GB)"),
    ).toBeTruthy();
    expect(
      screen.getByText("Tune the transcription for this computer"),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "40",
    );
    const current = document.querySelector("[aria-current='step']");
    expect(current?.textContent).toMatch(/Download the transcription/);
    expect(screen.getByText("Installing…")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mocks.install.cancel).toHaveBeenCalledTimes(1);
    expect(
      document.querySelector("[data-setting-id='stt-on-device-module']"),
    ).not.toBeNull();
  });

  it("shows a lit switch once measured, and turning it off writes the setting", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.config = { stt_on_device: true };
    setup();
    const sw = await screen.findByRole("switch", {
      name: "Transcribe on this computer",
    });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByText("Your meetings are transcribed here, without a server."),
    ).toBeTruthy();
    expect(screen.getByText("Active")).toBeTruthy();
    fireEvent.click(sw);
    expect(mocks.setSettings).toHaveBeenCalledWith({ stt_on_device: false });
  });

  // Story 12 : la dictée ne passe pas par ce poste.
  it("says under the switch that dictation uses the server", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.config = { stt_on_device: true };
    mocks.serverConfigured = true;
    const { unmount } = setup();
    expect(await screen.findByText("Dictation uses your server.")).toBeTruthy();
    unmount();
    mocks.serverConfigured = false;
    setup();
    expect(
      await screen.findByText("Dictation needs a transcription server."),
    ).toBeTruthy();
  });

  it("says nothing about dictation while the switch is off", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.serverConfigured = true;
    setup();
    await screen.findByText("Off: Syntheo uses your server.");
    expect(screen.queryByText("Dictation uses your server.")).toBeNull();
  });

  it("says what happens when the switch is off, with or without a server", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.serverConfigured = true;
    const { unmount } = setup();
    expect(
      await screen.findByText("Off: Syntheo uses your server."),
    ).toBeTruthy();
    expect(screen.getByText("Installed")).toBeTruthy();
    unmount();
    mocks.serverConfigured = false;
    setup();
    expect(
      await screen.findByText(
        "Off: no transcription until you turn it on or set up a server.",
      ),
    ).toBeTruthy();
  });

  it("says in plain words that a microphone-only profile leaves remote people out", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.commissioning = {
      profile: "one_stream",
      measures: [],
      measuredAt: 1,
    };
    setup();
    expect(
      await screen.findByText(
        /the people in your video calls will not be transcribed on this computer/,
      ),
    ).toBeTruthy();
  });

  it("explains an ineligible computer in one sentence and points to the server", async () => {
    forcePhase("ineligible");
    mocks.detail.outcome = {
      probe: { verdict: { kind: "refuse", reasons: ["no_avx2"] } } as Probe,
      profile: null,
      switchDecision: null,
    };
    setup();
    expect(
      await screen.findByText(
        "This computer is not powerful enough to transcribe a meeting on its own.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Use a transcription server, below.")).toBeTruthy();
    expect(screen.getByText("Not possible here")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/AVX2/);
  });

  it("says disk instead of power when the disk is the cause", async () => {
    forcePhase("ineligible");
    mocks.detail.outcome = {
      probe: {
        verdict: { kind: "refuse", reasons: ["not_enough_disk"] },
      } as Probe,
      profile: null,
      switchDecision: null,
    };
    setup();
    expect(
      await screen.findByText(/not enough free disk space on this computer/),
    ).toBeTruthy();
  });

  it("resumes an interrupted download on a click only", async () => {
    mocks.status = {
      ...mocks.status,
      models: {
        kind: "partial",
        presentBytes: 10,
        totalBytes: GB,
        resumable: true,
      },
    };
    setup();
    const resume = await screen.findByRole("button", {
      name: "Resume the installation",
    });
    expect(mocks.startOnDeviceInstall).not.toHaveBeenCalled();
    fireEvent.click(resume);
    expect(mocks.startOnDeviceInstall).toHaveBeenCalledTimes(1);
  });

  it("asks before replacing the server after an install", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.serverConfigured = true;
    mocks.detail.outcome = {
      probe: null,
      profile: "two_streams",
      switchDecision: "offer",
    };
    setup();
    expect(
      await screen.findByText("Use this computer instead of your server?"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use this computer" }));
    expect(mocks.acceptOnDeviceOffer).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Keep my server" }));
    expect(mocks.dismissOnDeviceOffer).toHaveBeenCalledTimes(1);
  });

  it("offers to tune again after an update, switch still on", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.config = { stt_on_device: true };
    mocks.commissioning = null;
    setup();
    expect(
      await screen.findByText(
        /Syntheo needs to tune itself again for this computer/,
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tune now" }));
    expect(mocks.remeasureOnDevice).toHaveBeenCalledTimes(1);
    expect(
      screen
        .getByRole("switch", { name: "Transcribe on this computer" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("shows the launch refusal, never « not powerful », when the program is blocked", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.commissioning = {
      profile: null,
      measures: [{ error: "execution_blocked" }],
      measuredAt: 1,
    };
    setup();
    await screen.findByRole("switch", { name: "Transcribe on this computer" });
    expect(screen.getByRole("alert").textContent).not.toBe("");
    expect(document.body.textContent).not.toMatch(/not powerful enough/);
  });

  it("says why the tuning did not complete, and tries again", async () => {
    forcePhase("failed");
    mocks.install.error = { step: "tuning", code: "network" };
    setup();
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /^Tuning did not complete: /,
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.startOnDeviceInstall).toHaveBeenCalledTimes(1);
  });

  it("uninstalls after a confirmation and turns the switch off", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.config = { stt_on_device: true };
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Uninstall" }));
    expect(
      screen.getByText("Remove transcription from this computer (1.1 GB)?"),
    ).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledTimes(1));
    expect(mocks.setSettings).toHaveBeenCalledWith({ stt_on_device: false });
  });

  it("says live transcription is paused when the switch is on but the models are missing", async () => {
    mocks.config = { stt_on_device: true };
    setup();
    const alert = await screen.findByTestId("on-device-missing");
    expect(alert.textContent).toMatch(
      /models are not installed: live transcription is paused/,
    );
    expect(
      screen.getByRole("button", { name: "Install on this computer" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Go back to the server" }),
    );
    expect(mocks.setSettings).toHaveBeenCalledWith({ stt_on_device: false });
  });

  it("says the models need an update when the switch is on", async () => {
    mocks.config = { stt_on_device: true };
    mocks.status = {
      ...mocks.status,
      models: {
        kind: "partial",
        presentBytes: 10,
        totalBytes: GB,
        resumable: false,
      },
    };
    setup();
    expect(
      (await screen.findByTestId("on-device-missing")).textContent,
    ).toMatch(/need an update/);
  });

  it("keeps the switch after a failed re-tune, with the reason", async () => {
    mocks.status = { ...mocks.status, models: installed };
    mocks.config = { stt_on_device: true };
    forcePhase("failed");
    mocks.install.error = { step: "tuning", code: "network" };
    setup();
    expect(
      await screen.findByRole("switch", {
        name: "Transcribe on this computer",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(
      /^Tuning did not complete: /,
    );
  });

  it("does not announce the download progress as it moves", async () => {
    mocks.detail.download = { doneBytes: 533_000_000, totalBytes: GB };
    forcePhase("downloading");
    setup();
    const step = await screen.findByText(/Download the transcription \(/);
    expect(step.closest("[aria-live]")).toBeNull();
  });
});
