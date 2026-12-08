import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ServerWizardDialog } from "./dialog";
import type { WizardKind } from "./open";

// Écran 3 de l'assistant : vérification, choix du modèle, « Terminer ».
// La vérification et l'écriture finale sont simulées ; le dialogue, les
// écrans et le choix du résultat sont les vrais.

const store = vi.hoisted(() => {
  let settings: Record<string, unknown> = {};
  const listeners = new Set<() => void>();
  return {
    get: () => settings,
    set: (patch: Record<string, unknown>) => {
      settings = { ...settings, ...patch };
      for (const listener of listeners) listener();
    },
    reset: () => {
      settings = {};
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  verifyWritingModel: vi.fn(),
  applyWizardWrites: vi.fn(async () => undefined),
  requestSettingFocus: vi.fn(),
  onDeviceAllowed: true,
}));

vi.mock("@tauri-apps/plugin-os", () => ({ platform: () => "linux" }));
vi.mock("./verify", () => ({
  verifyServer: mocks.verify,
  verifyWritingModel: mocks.verifyWritingModel,
}));
vi.mock("./writes", async (original) => ({
  ...(await original<typeof import("./writes")>()),
  applyWizardWrites: mocks.applyWizardWrites,
}));
vi.mock("~/settings/providers", () => ({
  setAiProvider: vi.fn(),
  useAiProvidersState: () => ({ isReady: true, providers: {} }),
}));
vi.mock("~/settings/queries", () => ({
  setSettingValues: vi.fn(),
  useSettingsReady: () => true,
}));
vi.mock("~/settings/ai/shared/cleartext-confirmations", () => ({
  confirmCleartextUrl: vi.fn(),
}));
vi.mock("~/settings/setting-focus", () => ({
  requestSettingFocus: mocks.requestSettingFocus,
}));
vi.mock("~/settings/ai/shared/server-connection", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("~/settings/ai/shared/server-connection")
  >()),
  useServerConnection: (kind: string) => ({
    baseUrl: "",
    apiKey: "",
    providerId: kind === "llm" ? "custom" : "openai",
  }),
}));
vi.mock("~/settings/managed", () => ({
  useManagedSettingIds: () => new Set<string>(),
}));
vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) =>
    useSyncExternalStore(store.subscribe, store.get)[key],
}));
vi.mock("~/stt/on-device", () => ({
  useOnDeviceStatus: () => ({
    data: { allowed: mocks.onDeviceAllowed },
  }),
}));

function Harness({ kind }: { kind: WizardKind }) {
  const [open, setOpen] = useState(true);
  return open ? (
    <ServerWizardDialog kind={kind} onClose={() => setOpen(false)} />
  ) : (
    <p>closed</p>
  );
}

function renderAtCheckStep(
  kind: WizardKind,
  { url = "https://ia.example.org/v1", key = "k" } = {},
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness kind={kind} />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Address"), {
    target: { value: url },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.change(screen.getByLabelText("Key"), { target: { value: key } });
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  store.reset();
  mocks.onDeviceAllowed = true;
});

afterEach(cleanup);

it("passerelle : recommande le modèle qui rédige et écrit seulement à Terminer", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: "qwen4-35b-a3b",
    usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
    excluded: [
      { id: "nemotron-3.5-asr-streaming", reason: "declared_transcription" },
    ],
  });
  renderAtCheckStep("llm", { url: "https://ia.example.org/v1", key: "k" });
  expect(await screen.findByText("All set")).toBeTruthy();
  expect(
    screen
      .getByRole("radio", { name: /qwen4-35b-a3b/ })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(screen.getByText("Recommended")).toBeTruthy();
  expect(
    screen.getByText(
      /Hidden because they cannot write: nemotron-3.5-asr-streaming \(transcription\)\./,
    ),
  ).toBeTruthy();
  expect(
    screen.getByText("Your next meetings will get their summary."),
  ).toBeTruthy();
  expect(mocks.applyWizardWrites).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() =>
    expect(mocks.applyWizardWrites).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          current_llm_model: "qwen4-35b-a3b",
        }),
      }),
      expect.anything(),
    ),
  );
  expect(await screen.findByText("closed")).toBeTruthy();
});

it("un seul modèle : aucune question", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: "qwen4-35b-a3b",
    usable: ["qwen4-35b-a3b"],
    excluded: [],
  });
  renderAtCheckStep("llm");
  await screen.findByText("All set");
  expect(screen.queryByText("Model that will write your summaries")).toBeNull();
  expect(screen.getByText("A model wrote a test sentence")).toBeTruthy();
});

it("sans clé : l'accès sans clé est annoncé", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: "m",
    usable: ["m"],
    excluded: [],
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness kind="llm" />
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByLabelText("Address"), {
    target: { value: "https://ia.example.org/v1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(screen.getByLabelText("I was not given a key"));
  fireEvent.click(screen.getByRole("button", { name: "Check" }));
  expect(await screen.findByText("Access without a key accepted")).toBeTruthy();
});

it("clé refusée : Corriger la clé revient à l'écran 2", async () => {
  mocks.verify.mockResolvedValue({
    status: "server_failed",
    failure: { ok: false, reason: "unauthorized", status: 401 },
  });
  renderAtCheckStep("llm");
  expect(await screen.findByText("The key is refused")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Fix the key" }));
  expect(screen.getByText("Do you have an access key?")).toBeTruthy();
  expect((screen.getByLabelText("Key") as HTMLInputElement).value).toBe("");
});

it("injoignable : Corriger l'adresse revient à l'écran 1", async () => {
  mocks.verify.mockResolvedValue({
    status: "server_failed",
    failure: { ok: false, reason: "unreachable" },
  });
  renderAtCheckStep("llm");
  expect(
    await screen.findByText(/The server does not answer at ia\.example\.org/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Fix the address" }));
  expect(screen.getByText("What is the server address?")).toBeTruthy();
});

it("certificat non reconnu : message dédié, Réessayer (issue 900)", async () => {
  mocks.verify.mockResolvedValue({
    status: "server_failed",
    failure: { ok: false, reason: "certificate" },
  });
  renderAtCheckStep("llm");
  expect(
    await screen.findByText(
      "This computer does not recognize this server's certificate. The IT department must install its certificate authority on this computer.",
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/does not answer/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(2));
});

it("quota de la sonde : Réessayer relance la vérification", async () => {
  mocks.verify.mockResolvedValue({
    status: "server_failed",
    failure: { ok: false, reason: "rate_limited", status: 429 },
  });
  renderAtCheckStep("llm");
  expect(
    await screen.findByText(/this key has reached its quota/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(mocks.verify).toHaveBeenCalledTimes(2));
});

it.each(["rate_limited", "unavailable", "timeout"])(
  "%s : Enregistrer quand même",
  async (reason) => {
    mocks.verify.mockResolvedValue({
      status: "llm_write_failed",
      model: "qwen4-35b-a3b",
      reason,
      usable: ["qwen4-35b-a3b"],
      excluded: [],
    });
    renderAtCheckStep("llm");
    expect(
      await screen.findByText(/You can save anyway: Syntheo will check again/),
    ).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Save anyway" }));
    await waitFor(() =>
      expect(mocks.applyWizardWrites).toHaveBeenCalledWith(
        expect.objectContaining({
          settings: expect.objectContaining({
            current_llm_model: "qwen4-35b-a3b",
          }),
        }),
        expect.anything(),
      ),
    );
  },
);

it.each(["no_text", "refused"])(
  "%s : pas d'enregistrement, autre modèle proposé",
  async (reason) => {
    mocks.verify.mockResolvedValue({
      status: "llm_write_failed",
      model: "qwen4-35b-a3b",
      reason,
      usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
      excluded: [],
    });
    mocks.verifyWritingModel.mockReturnValue(new Promise(() => {}));
    renderAtCheckStep("llm");
    await screen.findByText(/did not write a sentence/);
    expect(screen.queryByRole("button", { name: "Save anyway" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
    expect(screen.queryByRole("radio", { name: /qwen4-35b-a3b/ })).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: /mistral-small-3.2/ }));
    expect(mocks.verifyWritingModel).toHaveBeenCalledWith(
      expect.objectContaining({ model: "mistral-small-3.2" }),
      undefined,
      expect.anything(),
    );
  },
);

it("aucun modèle qui rédige", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_no_model",
    excluded: [{ id: "whisper-large-v3", reason: "name_not_writing" }],
  });
  renderAtCheckStep("llm");
  expect(
    await screen.findByText(/No model on this server could write/),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Finish" })).toBeNull();
});

it("protocole inconnu : enregistrer et choisir le protocole", async () => {
  mocks.verify.mockResolvedValue({ status: "stt_unknown_protocol" });
  renderAtCheckStep("stt", { url: "https://asr.example.org" });
  fireEvent.click(
    await screen.findByRole("button", { name: "Save and choose the protocol" }),
  );
  await waitFor(() =>
    expect(mocks.applyWizardWrites).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: expect.objectContaining({ id: "openai" }),
      }),
      expect.anything(),
    ),
  );
  expect(mocks.requestSettingFocus).toHaveBeenCalledWith("stt-protocol");
});

it("Sur ce poste allumé : question explicite, jamais de bascule silencieuse", async () => {
  store.set({ stt_on_device: true });
  mocks.verify.mockResolvedValue({
    status: "stt_ready",
    protocol: "nvidia",
    model: "nemotron",
  });
  renderAtCheckStep("stt", { url: "https://asr.example.org" });
  expect(
    await screen.findByText("Use this server instead of this computer?"),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Finish" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "No, keep this computer" }),
  );
  // L'import passe par ce poste (story 13) : le serveur gardé ne sert qu'à
  // la dictée.
  const kept = screen.getByText(
    /This computer keeps transcribing your meetings/,
  );
  expect(kept.textContent).toContain("it is used for dictation");
  expect(kept.textContent).not.toMatch(/import/i);
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() => expect(mocks.applyWizardWrites).toHaveBeenCalled());
  const [writes] = mocks.applyWizardWrites.mock.calls[0] as unknown as [
    { settings: Record<string, unknown> },
  ];
  expect(writes.settings).not.toHaveProperty("stt_on_device");
});

it("Sur ce poste allumé : oui remplace le poste", async () => {
  store.set({ stt_on_device: true });
  mocks.verify.mockResolvedValue({
    status: "stt_ready",
    protocol: "nvidia",
    model: "nemotron",
  });
  renderAtCheckStep("stt", { url: "https://asr.example.org" });
  fireEvent.click(
    await screen.findByRole("button", { name: "Yes, use this server" }),
  );
  expect(
    screen.getByText("Your next meetings will be transcribed by this server."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() => expect(mocks.applyWizardWrites).toHaveBeenCalled());
  const [writes] = mocks.applyWizardWrites.mock.calls[0] as unknown as [
    { settings: Record<string, unknown> },
  ];
  expect(writes.settings).toMatchObject({ stt_on_device: false });
});

it("Sur ce poste interdit : aucune question", async () => {
  store.set({ stt_on_device: true });
  mocks.onDeviceAllowed = false;
  mocks.verify.mockResolvedValue({
    status: "stt_ready",
    protocol: "nvidia",
    model: "nemotron",
  });
  renderAtCheckStep("stt", { url: "https://asr.example.org" });
  await screen.findByText("All set");
  expect(
    screen.queryByText("Use this server instead of this computer?"),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Finish" })).toHaveProperty(
    "disabled",
    false,
  );
});

it("fermer pendant la vérification n'écrit rien", async () => {
  mocks.verify.mockReturnValue(new Promise(() => {}));
  renderAtCheckStep("llm");
  expect(screen.getByText("Checking…")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(await screen.findByText("closed")).toBeTruthy();
  expect(mocks.applyWizardWrites).not.toHaveBeenCalled();
  expect((mocks.verify.mock.calls[0]![2] as AbortSignal).aborted).toBe(true);
});

it("le badge Recommandé reste sur le modèle recommandé après un autre choix", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: "qwen4-35b-a3b",
    usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
    excluded: [],
  });
  mocks.verifyWritingModel.mockResolvedValue({
    status: "llm_ready",
    model: "mistral-small-3.2",
    usable: ["qwen4-35b-a3b", "mistral-small-3.2"],
    excluded: [],
  });
  renderAtCheckStep("llm");
  await screen.findByText("All set");
  fireEvent.click(screen.getByRole("radio", { name: /mistral-small-3.2/ }));
  await waitFor(() =>
    expect(
      screen
        .getByRole("radio", { name: /mistral-small-3.2/ })
        .getAttribute("aria-checked"),
    ).toBe("true"),
  );
  expect(
    screen.getByRole("radio", { name: /qwen4-35b-a3b/ }).textContent,
  ).toMatch(/Recommended/);
  expect(
    screen.getByRole("radio", { name: /mistral-small-3.2/ }).textContent,
  ).not.toMatch(/Recommended/);
  fireEvent.click(screen.getByRole("button", { name: "Finish" }));
  await waitFor(() =>
    expect(mocks.applyWizardWrites).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          current_llm_model: "mistral-small-3.2",
        }),
      }),
      expect.anything(),
    ),
  );
});

it("une clé refusée pendant la phrase de test est dite refusée", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_write_failed",
    model: "m",
    reason: "unauthorized",
    usable: ["m"],
    excluded: [],
  });
  renderAtCheckStep("llm");
  expect(await screen.findByText("The key is refused")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Fix the key" })).toBeTruthy();
});

it("un enregistrement qui échoue le dit, sans fermer l'assistant", async () => {
  mocks.verify.mockResolvedValue({
    status: "llm_ready",
    model: "m",
    usable: ["m"],
    excluded: [],
  });
  mocks.applyWizardWrites.mockRejectedValueOnce(new Error("disk full"));
  renderAtCheckStep("llm");
  fireEvent.click(await screen.findByRole("button", { name: "Finish" }));
  expect(
    await screen.findByText(/The server could not be saved: disk full/),
  ).toBeTruthy();
  expect(screen.queryByText("closed")).toBeNull();
});
