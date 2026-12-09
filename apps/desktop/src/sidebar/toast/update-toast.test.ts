import { describe, expect, it, vi } from "vitest";

import { createUpdateToast, type UpdateToastState } from "./update-toast";

const actions = () => ({
  onUpdate: vi.fn(),
  onRestart: vi.fn(),
  onOpenUpdate: vi.fn(),
  onRetry: vi.fn(),
});

const available: UpdateToastState = {
  phase: "available",
  version: "0.9.1",
  installable: true,
  progress: null,
  blocker: null,
  error: null,
  failedStep: null,
};

function toast(state: Partial<UpdateToastState>, handlers = actions()) {
  return createUpdateToast({ ...available, ...state }, handlers, "en");
}

// Issue 906 : un seul bouton dans le toast, sans détour par les Paramètres.
describe("update toast", () => {
  it("offers one Update button that runs the whole update", () => {
    const handlers = actions();
    const shown = toast({}, handlers);

    expect(shown?.description).toBe("Version 0.9.1 is available");
    expect(shown?.primaryAction?.label).toBe("Update");
    void shown?.primaryAction?.onClick();
    expect(handlers.onUpdate).toHaveBeenCalledOnce();
    expect(handlers.onOpenUpdate).not.toHaveBeenCalled();
  });

  it("keeps the announcement with a link for .deb and MSI installs", () => {
    const handlers = actions();
    const shown = toast({ installable: false }, handlers);

    expect(shown?.primaryAction?.label).toBe("See the update");
    void shown?.primaryAction?.onClick();
    expect(handlers.onOpenUpdate).toHaveBeenCalledOnce();
    expect(handlers.onUpdate).not.toHaveBeenCalled();
  });

  it("shows the download progress where the button was, without action", () => {
    const shown = toast({
      phase: "downloading",
      progress: { downloaded: 42, total: 100 },
    });
    expect(shown).toMatchObject({
      id: "update-downloading",
      loading: true,
      description: "Downloading version 0.9.1… 42%",
    });
    expect(shown?.primaryAction).toBeUndefined();

    expect(
      toast({
        phase: "downloading",
        progress: { downloaded: 12_000_000, total: null },
      })?.description,
    ).toBe("Downloading version 0.9.1… 12 MB");
  });

  it("offers Restart to finish once downloaded, never restarting by itself", () => {
    const handlers = actions();
    const shown = toast({ phase: "ready" }, handlers);

    expect(shown?.primaryAction?.label).toBe("Restart to finish");
    expect(handlers.onRestart).not.toHaveBeenCalled();
    void shown?.primaryAction?.onClick();
    expect(handlers.onRestart).toHaveBeenCalledOnce();
  });

  it.each([
    ["listening", "Restart once the recording has ended."],
    ["summary", "Restart once the summary is written."],
  ] as const)("waits without a button while %s", (blocker, detail) => {
    const shown = toast({ phase: "ready", blocker });
    expect(shown).toMatchObject({ id: "update-waiting", detail });
    expect(shown?.primaryAction).toBeUndefined();
  });

  it("says Syntheo restarts while installing", () => {
    expect(toast({ phase: "installing" })).toMatchObject({
      loading: true,
      description: "Installing… Syntheo will restart.",
    });
  });

  it("keeps the error messages, with a retry except for a refused signature", () => {
    const handlers = actions();
    const failed = toast(
      { phase: "error", error: "interrupted", failedStep: "download" },
      handlers,
    );
    expect(failed).toMatchObject({
      variant: "error",
      description: "The download was interrupted. Try again.",
    });
    void failed?.primaryAction?.onClick();
    expect(handlers.onRetry).toHaveBeenCalledOnce();

    expect(
      toast({ phase: "error", error: "signature", failedStep: "install" })
        ?.primaryAction,
    ).toBeUndefined();
  });

  it("stays silent for a failed check, an unavailable build or no update", () => {
    expect(
      toast({ phase: "error", error: "offline", failedStep: "check" }),
    ).toBeNull();
    expect(toast({ phase: "unavailable" })).toBeNull();
    expect(toast({ phase: "idle" })).toBeNull();
    expect(toast({ version: null })).toBeNull();
  });

  it("is closed per version and per step, for the session", () => {
    expect(toast({})?.lifecycle).toEqual({
      type: "persistent",
      dismissal: "session",
      dismissalId: "update-available-0.9.1",
    });
    expect(toast({ phase: "ready" })?.lifecycle).toMatchObject({
      dismissalId: "update-ready-0.9.1",
    });
  });
});
