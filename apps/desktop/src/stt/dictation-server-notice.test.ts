import { beforeEach, expect, it, vi } from "vitest";

import {
  getDictationUsesServerMessage,
  notifyDictationUsesServerOnce,
  resetDictationServerNoticeForTests,
  shouldWarnDictationUsesServer,
} from "./dictation-server-notice";

const mocks = vi.hoisted(() => ({ toastInfo: vi.fn() }));

vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { info: mocks.toastInfo },
}));

beforeEach(() => {
  mocks.toastInfo.mockReset();
  resetDictationServerNoticeForTests();
});

it("warns only when this computer is chosen and a server is configured", () => {
  expect(
    shouldWarnDictationUsesServer({
      onDeviceChosen: true,
      serverConfigured: true,
    }),
  ).toBe(true);
  expect(
    shouldWarnDictationUsesServer({
      onDeviceChosen: false,
      serverConfigured: true,
    }),
  ).toBe(false);
  expect(
    shouldWarnDictationUsesServer({
      onDeviceChosen: true,
      serverConfigured: false,
    }),
  ).toBe(false);
});

it("shows the notice once per launch", () => {
  notifyDictationUsesServerOnce({
    onDeviceChosen: true,
    serverConfigured: true,
  });
  notifyDictationUsesServerOnce({
    onDeviceChosen: true,
    serverConfigured: true,
  });
  expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
  expect(mocks.toastInfo).toHaveBeenCalledWith(
    getDictationUsesServerMessage(),
    {
      id: "dictation-uses-server",
      duration: 8000,
    },
  );
  expect(getDictationUsesServerMessage()).toBe(
    "Transcription on this computer is on, but dictation still goes through your server.",
  );
});

it("keeps its single notice for a dictation that really goes to the server", () => {
  notifyDictationUsesServerOnce({
    onDeviceChosen: false,
    serverConfigured: true,
  });
  expect(mocks.toastInfo).not.toHaveBeenCalled();
  notifyDictationUsesServerOnce({
    onDeviceChosen: true,
    serverConfigured: true,
  });
  expect(mocks.toastInfo).toHaveBeenCalledTimes(1);
});
