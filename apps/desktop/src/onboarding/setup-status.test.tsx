import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SetupStatus } from "./setup-status";

const mocks = vi.hoisted(() => ({
  readiness: {
    transcription: "to_set_up",
    synthesis: "to_set_up",
    canInstallOnDevice: false,
  } as Record<string, unknown>,
  phase: "idle",
  progress: 0,
  start: vi.fn(),
  openServerWizard: vi.fn(),
  probe: vi.fn(),
}));

vi.mock("~/shared/setup-readiness", () => ({
  useSetupReadiness: () => mocks.readiness,
}));
vi.mock("~/stt/on-device-install", () => ({
  useOnDeviceInstall: () => ({
    phase: mocks.phase,
    progress: mocks.progress,
    start: mocks.start,
    cancel: vi.fn(),
    error: null,
  }),
}));
vi.mock("~/settings/ai/wizard/open", () => ({
  openServerWizard: mocks.openServerWizard,
}));
vi.mock("@syntheo/plugin-transcription", () => ({
  commands: { probeLocalTranscription: mocks.probe },
}));

function readiness(value: Record<string, unknown>) {
  mocks.readiness = value;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.phase = "idle";
  mocks.progress = 0;
});

afterEach(cleanup);

it("installs on this computer from the welcome screen", () => {
  readiness({
    transcription: "to_set_up",
    synthesis: "to_set_up",
    canInstallOnDevice: true,
  });
  render(<SetupStatus />);
  expect(screen.getByText("Before your first meeting:")).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Install on this computer" }),
  );
  expect(mocks.start).toHaveBeenCalledTimes(1);
});

it("opens the server wizard when this computer cannot transcribe", () => {
  readiness({
    transcription: "to_set_up",
    synthesis: "to_set_up",
    canInstallOnDevice: false,
  });
  render(<SetupStatus />);
  const rows = screen.getAllByRole("listitem");
  fireEvent.click(within(rows[0]!).getByRole("button", { name: "Set up" }));
  fireEvent.click(within(rows[1]!).getByRole("button", { name: "Set up" }));
  expect(mocks.openServerWizard.mock.calls).toEqual([["stt"], ["llm"]]);
  expect(within(rows[0]!).getByText("To set up")).toBeTruthy();
});

it("shows Ready without a button, and the install progress", () => {
  readiness({
    transcription: "installing",
    synthesis: "ready",
    canInstallOnDevice: true,
  });
  mocks.progress = 0.4;
  render(<SetupStatus />);
  expect(screen.getByText("Installing… 40%")).toBeTruthy();
  const synthesis = screen.getAllByRole("listitem")[1]!;
  expect(within(synthesis).getByText("Ready")).toBeTruthy();
  expect(within(synthesis).queryByRole("button")).toBeNull();
});

it("offers to try again after a failed install", () => {
  readiness({
    transcription: "to_set_up",
    synthesis: "ready",
    canInstallOnDevice: true,
  });
  mocks.phase = "failed";
  render(<SetupStatus />);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(mocks.start).toHaveBeenCalledTimes(1);
});

it("hides synthesis when the administrator turned it off", () => {
  readiness({
    transcription: "ready",
    synthesis: "hidden",
    canInstallOnDevice: false,
  });
  render(<SetupStatus />);
  expect(screen.getAllByRole("listitem")).toHaveLength(1);
});

it("runs nothing heavy when it appears", () => {
  readiness({
    transcription: "to_set_up",
    synthesis: "to_set_up",
    canInstallOnDevice: true,
  });
  render(<SetupStatus />);
  expect(mocks.start).not.toHaveBeenCalled();
  expect(mocks.probe).not.toHaveBeenCalled();
});

// Issue 939 : serveur imposé sans clé, que la sonde voit refuser. La ligne
// mène tout droit à la saisie de la clé, pas à l'adresse.
it("leads straight to the key when the server asks for one", () => {
  readiness({
    transcription: "ready",
    synthesis: "to_set_up",
    synthesisNeedsKey: true,
    canInstallOnDevice: false,
  });
  render(<SetupStatus />);
  const synthesis = screen.getAllByRole("listitem")[1]!;
  expect(within(synthesis).getByText("To set up")).toBeTruthy();
  expect(
    within(synthesis).queryByRole("button", { name: "Set up" }),
  ).toBeNull();
  fireEvent.click(
    within(synthesis).getByRole("button", { name: "Enter the key" }),
  );
  expect(mocks.openServerWizard.mock.calls).toEqual([["llm", { step: "key" }]]);
});

// Issue 943 : même règle pour la transcription imposée sans clé, même quand
// « Sur ce poste » pourrait s'installer.
it("leads straight to the transcription key when the server asks for one", () => {
  readiness({
    transcription: "to_set_up",
    transcriptionNeedsKey: true,
    synthesis: "ready",
    canInstallOnDevice: true,
  });
  render(<SetupStatus />);
  const transcription = screen.getAllByRole("listitem")[0]!;
  expect(within(transcription).getByText("To set up")).toBeTruthy();
  fireEvent.click(
    within(transcription).getByRole("button", { name: "Enter the key" }),
  );
  expect(mocks.openServerWizard.mock.calls).toEqual([["stt", { step: "key" }]]);
  expect(mocks.start).not.toHaveBeenCalled();
});
