import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerWizardDialog } from "./dialog";
import type { WizardKind } from "./open";

const mocks = vi.hoisted(() => ({
  // Lecture propre au corps de l'assistant : vide à son premier rendu, comme
  // une requête en direct qui démarre (QA 0.9.0-1, issue 899).
  connection: { baseUrl: "", apiKey: "", providerId: "custom" },
  providers: {} as Record<string, { base_url: string; api_key: string }>,
  sttProvider: undefined as string | undefined,
  checkProps: null as null | { baseUrl: string; apiKey: string },
  managed: new Set<string>(),
  setAiProvider: vi.fn(),
  setSettingValues: vi.fn(),
  onClose: vi.fn(),
  ready: true,
}));

vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => "windows" }));
vi.mock("~/settings/ai/shared/server-connection", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("~/settings/ai/shared/server-connection")
  >()),
  useServerConnection: () => mocks.connection,
}));
vi.mock("~/settings/managed", () => ({
  useManagedSettingIds: () => mocks.managed,
}));
vi.mock("~/settings/providers", () => ({
  setAiProvider: mocks.setAiProvider,
  useAiProvidersState: () => ({
    isReady: mocks.ready,
    providers: mocks.providers,
  }),
}));
vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
  useSettingsReady: () => mocks.ready,
}));
vi.mock("~/shared/config", () => ({
  useConfigValue: () => mocks.sttProvider,
}));
vi.mock("./check-step", () => ({
  CheckStep: (props: { baseUrl: string; apiKey: string }) => {
    mocks.checkProps = props;
    return <p>check step</p>;
  },
}));

/** Serveur enregistré, lu par le parent une fois prêt. */
function stored(baseUrl: string, apiKey: string, kind: WizardKind = "llm") {
  const id = kind === "llm" ? "llm:custom" : "stt:openai";
  mocks.providers = { [id]: { base_url: baseUrl, api_key: apiKey } };
}

function renderDialog(kind: WizardKind) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerWizardDialog kind={kind} onClose={mocks.onClose} />
    </QueryClientProvider>,
  );
}

function goToKeyStep(url: string) {
  fireEvent.change(screen.getByLabelText("Address"), {
    target: { value: url },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.connection = { baseUrl: "", apiKey: "", providerId: "custom" };
  mocks.providers = {};
  mocks.sttProvider = undefined;
  mocks.checkProps = null;
  mocks.managed = new Set();
  mocks.ready = true;
});

afterEach(cleanup);

it("valide l'adresse à la frappe et n'écrit rien à l'annulation", async () => {
  renderDialog("llm");
  const input = screen.getByLabelText("Address");
  fireEvent.change(input, { target: { value: "api.example.org" } });
  expect(
    screen.getByText("This is not a full address. It must start with https://"),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.change(input, { target: { value: "https://api.example.org/v1" } });
  expect(screen.getByText("Address looks right")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByText("Do you have an access key?")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(mocks.onClose).toHaveBeenCalled();
  expect(mocks.setAiProvider).not.toHaveBeenCalled();
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
});

it("closing the wizard writes nothing and keeps the previous server", () => {
  stored("https://old.example.org/v1", "old");
  renderDialog("llm");
  goToKeyStep("https://new.example.org/v1");
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "new" } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(screen.getByText("check step")).toBeTruthy();
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
  });
  expect(mocks.onClose).toHaveBeenCalled();
  expect(mocks.setAiProvider).not.toHaveBeenCalled();
  expect(mocks.setSettingValues).not.toHaveBeenCalled();
});

it("avertit en mots simples pour une adresse http vers une autre machine", () => {
  renderDialog("llm");
  fireEvent.change(screen.getByLabelText("Address"), {
    target: { value: "http://192.168.1.20:8000/v1" },
  });
  expect(
    screen.getByText(/Your notes would travel in clear text/),
  ).toBeTruthy();
  expect(screen.queryByText(/Tailscale/)).toBeNull();
  expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Use this address anyway" }),
  );
  expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    false,
  );
});

it("parle de l'audio pour une transcription en clair", () => {
  renderDialog("stt");
  fireEvent.change(screen.getByLabelText("Address"), {
    target: { value: "http://192.168.1.20:9000" },
  });
  expect(
    screen.getByText(/The audio of your meetings would travel in clear text/),
  ).toBeTruthy();
});

it("« Check » attend une clé ou la case", () => {
  renderDialog("stt");
  goToKeyStep("https://asr.example.org");
  expect(screen.getByRole("button", { name: "Check" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(screen.getByText(/stored in the Windows vault/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText("I was not given a key"));
  expect(screen.getByRole("button", { name: "Check" })).toHaveProperty(
    "disabled",
    false,
  );
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByText("What is the server address?")).toBeTruthy();
});

it("« Modifier » rouvre l'assistant prérempli", () => {
  stored("https://api.example.org/v1", "k");
  renderDialog("llm");
  expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
    "https://api.example.org/v1",
  );
  expect(screen.getByText("Summary server · step 1 of 3")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  // La clé n'est jamais réaffichée ; « Check » part avec la clé enregistrée.
  expect((screen.getByLabelText("Key") as HTMLInputElement).value).toBe("");
  expect(
    screen.getByText(
      /A key is saved for this server\. Leave the field empty to keep it\./,
    ),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(mocks.checkProps).toMatchObject({
    baseUrl: "https://api.example.org/v1",
    apiKey: "k",
  });
});

it("une nouvelle clé saisie remplace la clé enregistrée", () => {
  stored("https://api.example.org/v1", "k");
  renderDialog("llm");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: "k2" } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(mocks.checkProps).toMatchObject({ apiKey: "k2" });
});

// La clé enregistrée a été donnée pour l'ancien serveur : elle ne part pas
// vers une autre machine (issue 897).
it("une adresse vers une autre machine demande la clé", () => {
  stored("https://api.example.org/v1", "k");
  renderDialog("llm");
  goToKeyStep("https://other.example.org/v1");
  expect(screen.getByRole("button", { name: "Check" })).toHaveProperty(
    "disabled",
    true,
  );
  expect(
    screen.getByText(/The saved key was for the previous address/),
  ).toBeTruthy();
});

it("préremplit l'adresse de la transcription choisie", () => {
  mocks.sttProvider = "openai";
  stored("https://asr.example.org", "", "stt");
  renderDialog("stt");
  expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
    "https://asr.example.org",
  );
});

it("une adresse enregistrée sans clé coche la case", () => {
  stored("https://api.example.org/v1", "");
  renderDialog("llm");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(
    (screen.getByLabelText("I was not given a key") as HTMLInputElement)
      .checked,
  ).toBe(true);
});

it("never writes a managed setting : adresse imposée affichée sans champ", () => {
  stored("https://ia.example.org/v1", "");
  mocks.managed = new Set(["ai_provider:llm:custom"]);
  renderDialog("llm");
  expect(screen.queryByLabelText("Address")).toBeNull();
  expect(screen.getByText("https://ia.example.org/v1")).toBeTruthy();
  expect(screen.getByText("Address set by your administrator.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Continue" })).toHaveProperty(
    "disabled",
    false,
  );
});

it("attend le serveur enregistré avant de préremplir (« Modifier »)", () => {
  mocks.ready = false;
  const view = renderDialog("llm");
  expect(screen.queryByLabelText("Address")).toBeNull();
  mocks.ready = true;
  stored("https://api.example.org/v1", "k");
  view.rerender(
    <QueryClientProvider client={new QueryClient()}>
      <ServerWizardDialog kind="llm" onClose={mocks.onClose} />
    </QueryClientProvider>,
  );
  expect((screen.getByLabelText("Address") as HTMLInputElement).value).toBe(
    "https://api.example.org/v1",
  );
});

// Issue 939 : « Saisir la clé » (accueil, carte du serveur) ouvre
// l'assistant sur la clé, case « pas de clé » décochée, adresse gardée.
it("opens on the key step when asked, for a saved keyless server", () => {
  stored("https://synthese.exemple.fr/v1", "");
  mocks.managed = new Set(["ai_provider:llm:custom"]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerWizardDialog kind="llm" start="key" onClose={mocks.onClose} />
    </QueryClientProvider>,
  );
  expect(screen.getByText("Do you have an access key?")).toBeTruthy();
  const noKey = screen.getByRole("checkbox", {
    name: "I was not given a key",
  }) as HTMLInputElement;
  expect(noKey.checked).toBe(false);
  expect(screen.getByRole("button", { name: "Check" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.change(screen.getByLabelText("Key"), {
    target: { value: "sk-cle-fictive" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(mocks.checkProps).toMatchObject({
    baseUrl: "https://synthese.exemple.fr/v1",
    apiKey: "sk-cle-fictive",
  });
});

it("starts at the address when no server is saved, even if asked for the key", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServerWizardDialog kind="llm" start="key" onClose={mocks.onClose} />
    </QueryClientProvider>,
  );
  expect(screen.getByLabelText("Address")).toBeTruthy();
});
