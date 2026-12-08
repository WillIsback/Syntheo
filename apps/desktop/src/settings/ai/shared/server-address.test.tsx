import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 646 : HTTP clair hors de cette machine confirmé avant
// l'enregistrement, puis signalé en permanence.
const mocks = vi.hoisted(() => ({
  saved: {} as Record<string, { base_url?: string; api_key?: string }>,
  mutateAsync: vi.fn(async () => undefined),
  clear: vi.fn(async () => undefined),
  setSettingValues: vi.fn(async () => undefined),
  confirmCleartextUrl: vi.fn(async () => undefined),
  sttOnDevice: false,
  onDeviceAllowed: true as boolean | undefined,
}));

vi.mock("~/stt/on-device", () => ({
  useOnDeviceStatus: () => ({
    data:
      mocks.onDeviceAllowed === undefined
        ? undefined
        : { allowed: mocks.onDeviceAllowed },
  }),
}));

vi.mock("~/shared/config", () => ({
  useConfigValue: (key: string) =>
    key === "stt_on_device" ? mocks.sttOnDevice : undefined,
}));

vi.mock("./cleartext-confirmations", () => ({
  confirmCleartextUrl: mocks.confirmCleartextUrl,
}));

vi.mock("~/settings/providers", () => ({
  useAiProvidersState: () => ({ providers: mocks.saved, isReady: true }),
  useSetAiProvider: () => ({
    mutateAsync: mocks.mutateAsync,
    reset: vi.fn(),
    error: null,
  }),
  useClearAiProvider: () => ({
    mutateAsync: mocks.clear,
    isPending: false,
    error: null,
  }),
  isKeychainAccessError: () => false,
  repairKeychainAccess: vi.fn(),
}));

vi.mock("~/settings/queries", () => ({
  setSettingValues: mocks.setSettingValues,
}));
vi.mock("~/shared/ui/settings-alert", () => ({
  SettingsAlertToast: () => null,
}));
vi.mock("@syntheo/plugin-opener2", () => ({
  commands: { openUrl: vi.fn(async () => undefined) },
}));

import { ServerAddressForm } from "./server-address";

import { useServerWizard } from "~/settings/ai/wizard/open";

function renderForm(
  managed?: boolean,
  selectionManaged?: boolean,
  {
    kind = "stt",
    isCurrentProvider = true,
  }: { kind?: "stt" | "llm"; isCurrentProvider?: boolean } = {},
) {
  const client = new QueryClient();
  const tree = () => (
    <QueryClientProvider client={client}>
      <ServerAddressForm
        managed={managed}
        selectionManaged={selectionManaged}
        kind={kind}
        providerId="openai"
        label="Server address"
        placeholder="http://localhost:8000/v1"
        testing={false}
        onTest={vi.fn()}
        isCurrentProvider={isCurrentProvider}
      />
    </QueryClientProvider>
  );
  const view = render(tree());
  return { ...view, rerender: () => view.rerender(tree()) };
}

function typeAddress(value: string) {
  fireEvent.change(screen.getByPlaceholderText("http://localhost:8000/v1"), {
    target: { value },
  });
}

describe("ServerAddressForm, HTTP clair", () => {
  beforeEach(() => {
    mocks.saved = {};
    mocks.sttOnDevice = false;
    mocks.mutateAsync.mockClear();
  });
  afterEach(cleanup);

  it.each(["http://192.168.1.87:8000/v1", "http://gpu.tailnet.ts.net:8000/v1"])(
    "asks before saving %s, then shows a permanent notice",
    async (url) => {
      renderForm();
      typeAddress(url);

      const confirm = await screen.findByRole(
        "button",
        { name: "Use unencrypted HTTP anyway" },
        { timeout: 2000 },
      );
      expect(mocks.mutateAsync).not.toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain(
        `Unencrypted connection to ${new URL(url).host}`,
      );

      fireEvent.click(confirm);
      await waitFor(() =>
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
          base_url: url,
          api_key: "",
        }),
      );
      // Issue 665 : la confirmation est gardée, sans nouvelle demande au
      // lancement suivant.
      expect(mocks.confirmCleartextUrl).toHaveBeenCalledWith(url);
      expect(screen.getByRole("note").textContent).toContain(
        "Unencrypted connection",
      );
    },
  );

  it.each(["http://localhost:8000/v1", "https://asr.example.com/v1"])(
    "saves %s without any warning",
    async (url) => {
      renderForm();
      typeAddress(url);

      await waitFor(
        () =>
          expect(mocks.mutateAsync).toHaveBeenCalledWith({
            base_url: url,
            api_key: "",
          }),
        { timeout: 2000 },
      );
      expect(
        screen.queryByRole("button", { name: "Use unencrypted HTTP anyway" }),
      ).toBeNull();
      expect(screen.queryByRole("note")).toBeNull();
    },
  );

  it("keeps the permanent notice for an address saved before", () => {
    mocks.saved = { "stt:openai": { base_url: "http://192.168.1.87:8000/v1" } };
    renderForm();

    expect(screen.getByRole("note").textContent).toContain(
      "Unencrypted connection",
    );
    expect(
      screen.queryByRole("button", { name: "Use unencrypted HTTP anyway" }),
    ).toBeNull();
  });
});

// Issue 823 : le rappel permanent ne vaut que pour le serveur qui sert.
describe("ServerAddressForm, rappel du serveur qui sert", () => {
  beforeEach(() => {
    mocks.sttOnDevice = false;
    mocks.onDeviceAllowed = true;
    mocks.saved = {
      "stt:openai": { base_url: "http://192.168.1.87:8000/v1" },
      "llm:openai": { base_url: "http://10.0.0.5:8080/v1" },
    };
  });
  afterEach(cleanup);

  it("shows no notice on the card of a provider not selected", () => {
    renderForm(false, false, { isCurrentProvider: false });
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows no transcription notice while « On this computer » is chosen", () => {
    mocks.sttOnDevice = true;
    renderForm();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("keeps the transcription notice when « On this computer » is forbidden", () => {
    mocks.sttOnDevice = true;
    mocks.onDeviceAllowed = false;
    renderForm();
    expect(screen.getByRole("note").textContent).toContain(
      "Unencrypted connection",
    );
  });

  it("keeps the language model notice when « On this computer » is chosen", () => {
    mocks.sttOnDevice = true;
    renderForm(false, false, { kind: "llm" });
    expect(screen.getByRole("note").textContent).toContain(
      "Unencrypted connection",
    );
  });

  it("still asks before saving a new http address on any card", async () => {
    mocks.saved = {};
    renderForm(false, false, { isCurrentProvider: false });
    typeAddress("http://192.168.1.90:8000/v1");
    expect(
      await screen.findByRole(
        "button",
        { name: "Use unencrypted HTTP anyway" },
        { timeout: 2000 },
      ),
    ).toBeTruthy();
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
  });
});

// Issue 710 : adresse imposée par managed_settings.json.
describe("ServerAddressForm, adresse gérée", () => {
  beforeEach(() => {
    mocks.saved = {
      "stt:openai": { base_url: "https://asr.example.com/v1", api_key: "" },
    };
    mocks.mutateAsync.mockClear();
  });
  afterEach(cleanup);

  it("affiche l'adresse sans champ éditable ni « Réinitialiser »", () => {
    renderForm(true);

    expect(screen.getByTestId("server-address-managed").textContent).toBe(
      "https://asr.example.com/v1",
    );
    expect(
      screen.queryByPlaceholderText("http://localhost:8000/v1"),
    ).toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Reset/ })).toBeNull();
    expect(screen.queryByRole("note")).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Test connection",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
  });

  it("garde la clé API saisissable, sans toucher à l'adresse", async () => {
    renderForm(true);

    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-poste" },
    });

    await waitFor(
      () =>
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
          base_url: "https://asr.example.com/v1",
          api_key: "sk-poste",
        }),
      { timeout: 2000 },
    );
    expect(
      screen.queryByRole("button", { name: "Use unencrypted HTTP anyway" }),
    ).toBeNull();
  });

  // Le formulaire garde l'adresse qu'il avait au montage : sans le
  // garde-fou de onSubmit, la saisie de la clé réécrirait cette adresse
  // périmée par-dessus celle qu'impose désormais la politique.
  it("enregistre la clé avec l'adresse imposée en vigueur, pas celle du montage", async () => {
    const view = renderForm(true);
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-1" },
    });
    await waitFor(() => expect(mocks.mutateAsync).toHaveBeenCalled(), {
      timeout: 2000,
    });
    mocks.mutateAsync.mockClear();

    mocks.saved = {
      "stt:openai": { base_url: "https://asr2.example.com/v1", api_key: "" },
    };
    view.rerender();
    fireEvent.change(screen.getByLabelText("API key"), {
      target: { value: "sk-2" },
    });

    await waitFor(
      () =>
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
          base_url: "https://asr2.example.com/v1",
          api_key: "sk-2",
        }),
      { timeout: 2000 },
    );
    expect(mocks.mutateAsync).not.toHaveBeenCalledWith(
      expect.objectContaining({ base_url: "https://asr.example.com/v1" }),
    );
  });

  // Politique limitée au protocole ou au modèle : l'adresse de ce
  // fournisseur n'est pas gérée. Elle reste saisissable, y compris quand une
  // adresse est déjà enregistrée à l'ouverture (remontage de la carte).
  it("adresse non gérée, déjà enregistrée : le champ reste saisissable", async () => {
    renderForm(false, true);

    expect(screen.queryByTestId("server-address-managed")).toBeNull();
    typeAddress("https://asr2.example.com/v1");
    await waitFor(
      () =>
        expect(mocks.mutateAsync).toHaveBeenCalledWith({
          base_url: "https://asr2.example.com/v1",
          api_key: "",
        }),
      { timeout: 2000 },
    );
  });

  // Modèle géré : « Réinitialiser » oublie l'adresse sans tenter de vider le
  // modèle, que le déclencheur refuserait.
  it("modèle géré : « Réinitialiser » n'écrit pas le modèle", async () => {
    mocks.clear.mockClear();
    mocks.setSettingValues.mockClear();
    renderForm(false, true);

    fireEvent.click(screen.getByRole("button", { name: "Reset this server…" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() => expect(mocks.clear).toHaveBeenCalled());
    // Le bouton de confirmation disparaît une fois la réinitialisation finie.
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Reset" })).toBeNull(),
    );
    expect(mocks.setSettingValues).not.toHaveBeenCalled();
  });

  it("modèle non géré : « Réinitialiser » vide le modèle courant", async () => {
    mocks.setSettingValues.mockClear();
    renderForm();

    fireEvent.click(screen.getByRole("button", { name: "Reset this server…" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));

    await waitFor(() =>
      expect(mocks.setSettingValues).toHaveBeenCalledWith({
        current_stt_model: "",
      }),
    );
  });

  it("non géré : champ d'adresse et « Réinitialiser » présents", () => {
    renderForm();

    expect(
      screen.getByPlaceholderText("http://localhost:8000/v1"),
    ).toBeTruthy();
    expect(screen.queryByTestId("server-address-managed")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reset this server…" }),
    ).toBeTruthy();
  });
});

// Issue 719 : « Réinitialiser ce serveur… » apparaît dès le premier
// enregistrement de l'adresse, sans aller-retour de page.
describe("ServerAddressForm, premier enregistrement", () => {
  beforeEach(() => {
    mocks.saved = {};
    mocks.mutateAsync.mockClear();
  });
  afterEach(cleanup);

  it("propose « Réinitialiser » juste après le premier enregistrement", async () => {
    renderForm(false, true);
    expect(screen.queryByRole("button", { name: "Reset this server…" })).toBe(
      null,
    );

    typeAddress("https://asr.example.com/v1");

    await waitFor(
      () =>
        expect(
          screen.getByRole("button", { name: "Reset this server…" }),
        ).toBeTruthy(),
      { timeout: 2000 },
    );
  });
});

// Story 4 : « Avancé » suit l'assistant sans recharger, sans jamais remonter
// le champ pendant la frappe.
describe("lien avec l'assistant", () => {
  afterEach(cleanup);

  it("affiche la nouvelle adresse après l'assistant", () => {
    mocks.saved = {
      "stt:openai": { base_url: "https://ancien.example.org/v1", api_key: "" },
    };
    const view = renderForm();
    const input = () =>
      screen.getByLabelText("Server address") as HTMLInputElement;
    expect(input().value).toBe("https://ancien.example.org/v1");
    mocks.saved = {
      "stt:openai": {
        base_url: "https://nouveau.example.org/v1",
        api_key: "k",
      },
    };
    act(() => useServerWizard.getState().bump("stt"));
    view.rerender();
    expect(input().value).toBe("https://nouveau.example.org/v1");
  });

  it("aucun « Avancé » imbriqué : la clé et « Réinitialiser » sont visibles", () => {
    mocks.saved = {
      "stt:openai": { base_url: "https://asr.example.com/v1", api_key: "" },
    };
    renderForm();
    expect(screen.queryByText("Advanced")).toBeNull();
    expect(screen.getByLabelText("API key")).toBeTruthy();
    expect(
      (screen.getByLabelText("API key") as HTMLInputElement).placeholder,
    ).toBe("Leave empty if you were not given a key");
  });
});
