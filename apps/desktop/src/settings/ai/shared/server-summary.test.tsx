import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerSummaryCard } from "./server-summary";

import { useServerWizard } from "~/settings/ai/wizard/open";

const mocks = vi.hoisted(() => ({
  connection: {
    baseUrl: "",
    apiKey: "",
    providerId: "openai",
    state: { status: "unconfigured" },
  } as Record<string, unknown>,
  managed: new Set<string>(),
}));

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("./paste-key-offer", () => ({ PasteKeyOffer: () => null }));
vi.mock("./server-connection", () => ({
  useServerConnection: () => mocks.connection,
}));
vi.mock("~/settings/managed", () => ({
  useManagedSettingIds: () => mocks.managed,
  useIntelligenceDisabled: () => ({ managed: false, blocked: false }),
}));

beforeEach(() => {
  mocks.managed = new Set();
  mocks.connection = {
    baseUrl: "",
    apiKey: "",
    providerId: "openai",
    state: { status: "unconfigured" },
  };
  useServerWizard.getState().close();
});

afterEach(cleanup);

it("transcription sans serveur : bouton Configurer un serveur", () => {
  render(<ServerSummaryCard kind="stt" />);
  expect(
    screen.getByText(
      "Did your IT department or a provider give you a server address?",
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Set up a server" }));
  expect(useServerWizard.getState().kind).toBe("stt");
});

it("synthèse sans serveur : bouton Configurer", () => {
  mocks.connection = { ...mocks.connection, providerId: "custom" };
  render(<ServerSummaryCard kind="llm" />);
  fireEvent.click(screen.getByRole("button", { name: "Set up" }));
  expect(useServerWizard.getState().kind).toBe("llm");
});

it("résumé et Modifier", () => {
  mocks.connection = {
    baseUrl: "https://api.example.fr/v1",
    apiKey: "k",
    providerId: "openai",
    state: {
      status: "connected",
      latencyMs: 5,
      protocol: "openai",
      models: [],
      entries: [],
    },
  };
  render(<ServerSummaryCard kind="stt" />);
  expect(
    screen.getByText("Transcription by api.example.fr, key saved."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(useServerWizard.getState().kind).toBe("stt");
});

it("transcription sans clé", () => {
  mocks.connection = {
    baseUrl: "http://localhost:9000",
    apiKey: "",
    providerId: "nvidia",
    state: { status: "untested" },
  };
  render(<ServerSummaryCard kind="stt" />);
  expect(
    screen.getByText("Transcription by localhost:9000 (no key)."),
  ).toBeTruthy();
});

it("synthèse : nom du modèle dans le résumé", () => {
  mocks.connection = {
    baseUrl: "https://ia.example.org/v1",
    apiKey: "",
    providerId: "custom",
    state: {
      status: "connected",
      latencyMs: 5,
      protocol: "openai",
      models: [],
      entries: [],
    },
  };
  render(<ServerSummaryCard kind="llm" model="qwen4-35b-a3b" />);
  expect(
    screen.getByText("Summary by ia.example.org, model qwen4-35b-a3b."),
  ).toBeTruthy();
});

it("échec : bandeau d'échec comme aujourd'hui", () => {
  mocks.connection = {
    baseUrl: "https://ia.example.org/v1",
    apiKey: "",
    providerId: "custom",
    state: { status: "failed", failure: { ok: false, reason: "unreachable" } },
  };
  render(<ServerSummaryCard kind="llm" model="m" />);
  expect(screen.getByRole("alert").textContent).toMatch(
    /The server did not answer at ia\.example\.org/,
  );
});

it("tout imposé : pas de bouton", () => {
  mocks.managed = new Set([
    "ai_provider:stt:openai",
    "current_stt_provider",
    "current_stt_model",
  ]);
  mocks.connection = {
    baseUrl: "https://asr.example.org",
    apiKey: "",
    providerId: "openai",
    state: { status: "untested" },
  };
  render(<ServerSummaryCard kind="stt" />);
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(screen.getByText("Set by your administrator.")).toBeTruthy();
});

it("rappelle une connexion non chiffrée", () => {
  mocks.connection = {
    baseUrl: "http://192.168.1.20:8000/v1",
    apiKey: "",
    providerId: "custom",
    state: { status: "untested" },
  };
  render(<ServerSummaryCard kind="llm" model="m" />);
  expect(document.querySelector("[data-cleartext-notice]")).not.toBeNull();
});

it("pas de rappel pour une adresse chiffrée", () => {
  mocks.connection = {
    baseUrl: "https://ia.example.org/v1",
    apiKey: "",
    providerId: "custom",
    state: { status: "untested" },
  };
  render(<ServerSummaryCard kind="llm" model="m" />);
  expect(document.querySelector("[data-cleartext-notice]")).toBeNull();
});
