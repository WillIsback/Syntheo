import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LlmNoServerCard } from "./no-server-card";

import { useServerWizard } from "~/settings/ai/wizard/open";

const mocks = vi.hoisted(() => ({
  gpu: { sufficient: false, vramBytes: null, name: null, isLoading: false } as {
    sufficient: boolean;
    vramBytes: number | null;
    name: string | null;
    isLoading: boolean;
  },
  openUrl: vi.fn(async (_url: string) => ({ status: "ok", data: null })),
}));

vi.mock("~/stt/dedicated-gpu", async (original) => ({
  ...(await original<typeof import("~/stt/dedicated-gpu")>()),
  useDedicatedGpu: () => mocks.gpu,
}));
vi.mock("@syntheo/plugin-opener2", () => ({
  commands: { openUrl: mocks.openUrl },
}));

// Nom de la plateforme publique, écrit à l'envers pour que ce test ne le
// cite pas (anti-objectif de la spec 0.9.0).
const PUBLIC_PLATFORM = "trebla".split("").reverse().join("");

beforeEach(() => {
  vi.clearAllMocks();
  useServerWizard.getState().close();
});

afterEach(cleanup);

const headings = () =>
  screen.getAllByRole("heading", { level: 4 }).map((h) => h.textContent);

it("sans carte graphique : deux options, dans l'ordre", () => {
  mocks.gpu = {
    sufficient: false,
    vramBytes: null,
    name: null,
    isLoading: false,
  };
  render(<LlmNoServerCard />);
  expect(
    screen.getByText("How do you want to get your summaries?"),
  ).toBeTruthy();
  expect(screen.queryByText("Run a model on this computer")).toBeNull();
  expect(headings()).toEqual([
    "I already have an address and a key",
    "Use an AI provider",
  ]);
});

it("carte de 12 Go : l'option « sur ce poste » apparaît avec la mémoire", () => {
  mocks.gpu = {
    sufficient: true,
    vramBytes: 12 * 1024 ** 3,
    name: "RTX",
    isLoading: false,
  };
  render(<LlmNoServerCard />);
  expect(screen.getByText("12 GB graphics card detected")).toBeTruthy();
  expect(headings()).toEqual([
    "I already have an address and a key",
    "Run a model on this computer",
    "Use an AI provider",
  ]);
});

it("boutons : assistant et pages de la doc", () => {
  mocks.gpu = {
    sufficient: true,
    vramBytes: 12 * 1024 ** 3,
    name: "RTX",
    isLoading: false,
  };
  render(<LlmNoServerCard />);
  fireEvent.click(screen.getByRole("button", { name: "Set up" }));
  expect(useServerWizard.getState().kind).toBe("llm");
  fireEvent.click(screen.getByRole("button", { name: "See the guide" }));
  fireEvent.click(
    screen.getByRole("button", { name: "See compatible providers" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Connect your personal access" }),
  );
  expect(
    mocks.openUrl.mock.calls.map((call) => (call as unknown as [string])[0]),
  ).toEqual([
    "https://docs.syntheo.studio/en/local-model",
    "https://docs.syntheo.studio/en/ai-providers",
    "https://docs.syntheo.studio/en/public-agent-access",
  ]);
});

it("la ligne rassurante et la sous-ligne suivent les options", () => {
  render(<LlmNoServerCard />);
  expect(
    screen.getByText(
      "Your notes only go to the server you choose, and Syntheo checks the connection before using it.",
    ),
  ).toBeTruthy();
  expect(screen.getByText("Are you a French civil servant?")).toBeTruthy();
});

it("ne nomme ni fournisseur ni service public", () => {
  mocks.gpu = {
    sufficient: true,
    vramBytes: 12 * 1024 ** 3,
    name: "RTX",
    isLoading: false,
  };
  const { container } = render(<LlmNoServerCard />);
  expect(container.textContent).not.toMatch(
    new RegExp(
      `${PUBLIC_PLATFORM}|for computer people|pour les informaticiens`,
      "i",
    ),
  );
});
