import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerStatusDot } from "./settings-server-status";

const mocks = vi.hoisted(() => ({
  connection: {} as Record<string, unknown>,
}));

vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: () => mocks.connection,
}));
vi.mock("~/stt/usable-transcription", () => ({
  useUsableTranscription: () => ({ isLoading: false, active: "server" }),
}));
vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (select: (state: Record<string, unknown>) => unknown) =>
    select({
      currentTab: null,
      updateSettingsTabState: vi.fn(),
      openNew: vi.fn(),
    }),
}));
vi.mock("~/settings/setting-focus", () => ({ requestSettingFocus: vi.fn() }));

const refused = {
  status: "failed",
  failure: { ok: false, reason: "unauthorized", status: 401 },
};

beforeEach(() => {
  mocks.connection = { apiKey: "", disabled: false, state: refused };
});

afterEach(cleanup);

// Issue 945 : le menu des paramètres dit « clé manquante » quand aucune clé
// n'est enregistrée, « clé refusée » seulement quand une clé a été envoyée.
it("synthèse sans clé refusée : clé manquante", () => {
  render(<ServerStatusDot kind="llm" />);
  expect(screen.getByTitle("Synthesis · key missing")).toBeTruthy();
});

it("synthèse avec clé refusée : clé refusée", () => {
  mocks.connection = {
    apiKey: "sk-cle-fictive",
    disabled: false,
    state: refused,
  };
  render(<ServerStatusDot kind="llm" />);
  expect(screen.getByTitle("Synthesis · key refused")).toBeTruthy();
});

it("transcription sans clé refusée : clé manquante", () => {
  render(<ServerStatusDot kind="stt" />);
  expect(screen.getByTitle("Transcription · key missing")).toBeTruthy();
});
