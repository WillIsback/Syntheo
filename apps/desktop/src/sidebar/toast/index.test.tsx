import { i18n } from "@lingui/core";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  dismissToast: vi.fn(),
  openNew: vi.fn(),
  updateSettingsTabState: vi.fn(),
  clearDevtoolsPreview: vi.fn(),
  message: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  loading: vi.fn(),
  dismiss: vi.fn(),
  dismissedToastIds: new Set<string>(),
  sessionMode: "inactive",
  live: {
    status: "inactive" as "inactive" | "active" | "finalizing",
    sessionId: null as string | null,
  },
  currentTab: {
    type: "empty",
  } as {
    type: string;
    id?: string;
    state?: { tab?: string; view?: { type: string } };
  },
  config: {
    current_llm_provider: "local" as string | null,
    current_llm_model: "model" as string | null,
    current_stt_provider: "local" as string | null,
    current_stt_model: "model" as string | null,
    stt_on_device: false as boolean,
  },
  onDevice: null as unknown,
  commissioning: null as unknown,
  onDeviceLoading: false,
  commissioningLoading: false,
  llmManagedOff: false,
  sttKeyMissing: false,
  llmStatus: { status: "success", providerId: "custom", isHosted: false } as {
    status: string;
    [key: string]: unknown;
  },
  openServerWizard: vi.fn(),
  locale: "en",
}));

// Issue 960 : la langue active, lue par ToastNotifications. Les textes
// passent par le vrai i18n global (@lingui/core/macro compilé).
vi.mock("@lingui/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@lingui/react")>()),
  useLingui: () => ({ i18n: { locale: mocks.locale } }),
}));

vi.mock("~/settings/managed", () => ({
  useIntelligenceDisabled: () => ({
    managed: mocks.llmManagedOff,
    blocked: mocks.llmManagedOff,
  }),
}));

vi.mock("@syntheo/ui/components/ui/toast", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@syntheo/ui/components/ui/toast")>();
  return {
    ...actual,
    toast: {
      message: mocks.message,
      error: mocks.error,
      warning: mocks.warning,
      loading: mocks.loading,
      dismiss: mocks.dismiss,
    },
  };
});

vi.mock("~/shared/config", () => ({
  useConfigValues: () => mocks.config,
}));

vi.mock("~/store/zustand/devtools-toast-preview", () => ({
  useDevtoolsToastPreview: (
    selector: (state: { preview: null; clearPreview: () => void }) => unknown,
  ) =>
    selector({
      preview: null,
      clearPreview: mocks.clearDevtoolsPreview,
    }),
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (
    selector: (state: {
      currentTab: typeof mocks.currentTab;
      openNew: () => void;
      updateSettingsTabState: () => void;
    }) => unknown,
  ) =>
    selector({
      currentTab: mocks.currentTab,
      openNew: mocks.openNew,
      updateSettingsTabState: mocks.updateSettingsTabState,
    }),
}));

vi.mock("~/stt/capabilities", () => ({
  isConfiguredSttModel: (provider?: string | null, model?: string | null) =>
    !!provider && !!model,
  isSyntheoCloudSttModel: () => false,
}));

vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({
    serverConn:
      mocks.config.current_stt_provider && mocks.config.current_stt_model
        ? { provider: mocks.config.current_stt_provider }
        : null,
    serverKeyMissing: mocks.sttKeyMissing,
    // Comme useSTTConnection : l'état du poste ne compte que s'il est choisi.
    isLoading: !!mocks.config.stt_on_device && mocks.onDeviceLoading,
  }),
}));

vi.mock("~/ai/hooks/useLLMConnection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/ai/hooks/useLLMConnection")>()),
  useLLMConnectionStatus: () => mocks.llmStatus,
}));

vi.mock("~/settings/ai/wizard/open", () => ({
  openServerWizard: mocks.openServerWizard,
}));

vi.mock("~/stt/on-device", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/stt/on-device")>()),
  useOnDeviceStatus: () => ({
    data: mocks.onDevice,
    isLoading: mocks.onDeviceLoading,
  }),
  useOnDeviceCommissioning: () => ({
    data: mocks.commissioning,
    isLoading: mocks.commissioningLoading,
  }),
}));

vi.mock("~/stt/contexts", () => ({
  useListener: (
    selector: (state: {
      getSessionMode: () => string;
      live: typeof mocks.live;
    }) => unknown,
  ) => selector({ getSessionMode: () => mocks.sessionMode, live: mocks.live }),
}));

vi.mock("./useDismissedToasts", () => ({
  useDismissedToasts: () => ({
    dismissToast: mocks.dismissToast,
    isDismissed: (id: string) => mocks.dismissedToastIds.has(id),
  }),
}));

import { ToastNotifications } from "./index";

import { messages as frMessages } from "~/i18n/locales/fr/messages";
import { useUpdater } from "~/services/updater/store";

const storedValues = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storedValues.get(key) ?? null,
  setItem: (key: string, value: string) => storedValues.set(key, value),
  removeItem: (key: string) => storedValues.delete(key),
  clear: () => storedValues.clear(),
};

describe("ToastNotifications", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", localStorageMock);
    mocks.dismissToast.mockClear();
    mocks.message.mockClear();
    mocks.error.mockClear();
    mocks.warning.mockClear();
    mocks.loading.mockClear();
    mocks.dismiss.mockClear();
    mocks.dismissedToastIds.clear();
    localStorage.clear();
    mocks.live = { status: "inactive", sessionId: null };
    mocks.openNew.mockClear();
    mocks.updateSettingsTabState.mockClear();
    // Hors de l'accueil principal, qui a son propre bandeau (story 7).
    mocks.currentTab = {
      type: "sessions",
      id: "note",
    } as typeof mocks.currentTab;
    mocks.config.current_llm_provider = "local";
    mocks.config.current_llm_model = "model";
    mocks.config.current_stt_provider = "local";
    mocks.config.current_stt_model = "model";
    mocks.config.stt_on_device = false;
    mocks.onDevice = null;
    mocks.commissioning = null;
    mocks.onDeviceLoading = false;
    mocks.commissioningLoading = false;
    mocks.llmManagedOff = false;
    mocks.sttKeyMissing = false;
    mocks.llmStatus = { status: "success", providerId: "custom" };
    mocks.openServerWizard.mockClear();
  });

  // Issue 960 : passer en français depuis les Paramètres laissait le toast
  // affiché en anglais jusqu'à la page suivante.
  it("translates the shown toast as soon as the language changes", () => {
    mocks.config.current_stt_provider = null;
    const { rerender } = render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));
    expect(mocks.message).toHaveBeenLastCalledWith(
      "Transcription provider needed",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Add" }),
      }),
    );

    try {
      i18n.load("fr", frMessages);
      act(() => {
        i18n.activate("fr");
        mocks.locale = "fr";
      });
      rerender(<ToastNotifications />);

      expect(mocks.message).toHaveBeenLastCalledWith(
        "Fournisseur de transcription requis",
        expect.objectContaining({
          action: expect.objectContaining({ label: "Ajouter" }),
        }),
      );
    } finally {
      i18n.activate("en");
      mocks.locale = "en";
    }
  });

  // Issues 943 et 949 : serveur sans clé que la sonde voit refuser. Le toast
  // mène tout droit à la saisie de la clé.
  it.each([
    ["stt", "The transcription server needs a key"],
    ["llm", "The summary server needs a key"],
  ] as const)("asks for the missing %s key", (kind, description) => {
    if (kind === "stt") {
      mocks.config.current_stt_provider = null;
      mocks.sttKeyMissing = true;
    } else {
      mocks.llmStatus = {
        status: "error",
        reason: "missing_config",
        providerId: "custom",
        missing: ["api_key"],
      };
    }
    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));
    const call = mocks.message.mock.calls.find((c) => c[0] === description);
    expect(call).toBeTruthy();
    expect(
      mocks.message.mock.calls.some(
        (c) => c[0] === "Transcription provider needed",
      ),
    ).toBe(false);
    call![1].action.onClick();
    expect(mocks.openServerWizard).toHaveBeenCalledWith(kind, { step: "key" });
  });

  // Issue 707 : synthèse coupée par l'administration, aucun modèle de
  // langage à demander.
  it.each([
    [false, true],
    [true, false],
  ])(
    "asks for a language model only when synthesis is not managed off (managed off: %s)",
    (managedOff, shown) => {
      mocks.config.current_llm_provider = "";
      mocks.config.current_llm_model = "";
      mocks.llmManagedOff = managedOff;

      render(<ToastNotifications />);
      act(() => vi.advanceTimersByTime(500));

      const descriptions = mocks.message.mock.calls.map((call) => call[0]);
      expect(descriptions.includes("Language model needed")).toBe(shown);
    },
  );

  // Issue 632 : dans une fenêtre étroite, la notification recouvrait la
  // capsule et le bouton Export sans pouvoir être fermée. Elle a maintenant
  // un bouton de fermeture et ne revient pas pendant la session.
  it("lets the language model notice be closed for the session", () => {
    mocks.config.current_llm_provider = "";
    mocks.config.current_llm_model = "";

    const view = render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const call = mocks.message.mock.calls.find(
      (args) => args[0] === "Language model needed",
    );
    expect(call?.[1]).toMatchObject({ closeButton: true, dismissible: true });

    act(() => call?.[1].onDismiss());
    mocks.message.mockClear();
    view.rerender(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    expect(
      mocks.message.mock.calls.some(
        (args) => args[0] === "Language model needed",
      ),
    ).toBe(false);
  });

  // QA de 0.8.0-2 (William) : seule la transcription sur ce poste, prête.
  it("asks for no transcription provider when this computer is ready", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = true;
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = {
      profile: "two_streams",
      measures: [],
      measuredAt: 1,
    };

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).not.toContain("Transcription provider needed");
  });

  // Revue de 8d988afd : « Sur ce poste » choisi mais pas mesuré a son propre
  // toast ; « Fournisseur requis » n'y changerait rien.
  it("says this computer is not ready when it is chosen but not measured", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = true;
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = { profile: null, measures: [], measuredAt: 1 };

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).not.toContain("Transcription provider needed");
    expect(descriptions).toContain(
      "Transcription on this computer is not ready",
    );
  });

  it("says this computer is not ready even with a configured server", () => {
    mocks.config.stt_on_device = true;
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "missing", totalBytes: 1 },
      downloadable: true,
    };

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).not.toContain("Transcription provider needed");
    expect(descriptions).toContain(
      "Transcription on this computer is not ready",
    );
  });

  it("shows no transcription toast while the measurement loads", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = true;
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = undefined;
    mocks.commissioningLoading = true;

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).not.toContain("Transcription provider needed");
    expect(descriptions).not.toContain(
      "Transcription on this computer is not ready",
    );
  });

  it("asks for no provider while the state of this computer loads", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = true;
    mocks.onDeviceLoading = true;

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).not.toContain("Transcription provider needed");
    expect(descriptions).not.toContain(
      "Transcription on this computer is not ready",
    );
  });

  it("asks for a provider without any transcription source", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = false;

    render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const descriptions = mocks.message.mock.calls.map((call) => call[0]);
    expect(descriptions).toContain("Transcription provider needed");
  });

  // Issue 778 : à 910×600, « Fournisseur de transcription requis » couvrait
  // « Commencer l'écoute ». Il se ferme pour la session, même si une ancienne
  // version l'avait rangé parmi les toasts fermés pour toujours.
  it("lets the transcription provider notice be closed for the session", () => {
    mocks.config.current_stt_provider = null;
    mocks.config.current_stt_model = null;
    mocks.config.stt_on_device = false;
    mocks.dismissedToastIds.add("missing-stt");

    const view = render(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    const call = mocks.message.mock.calls.find(
      (args) => args[0] === "Transcription provider needed",
    );
    expect(call?.[1]).toMatchObject({ closeButton: true, dismissible: true });

    act(() => call?.[1].onDismiss());
    mocks.message.mockClear();
    view.rerender(<ToastNotifications />);
    act(() => vi.advanceTimersByTime(500));

    expect(
      mocks.message.mock.calls.some(
        (args) => args[0] === "Transcription provider needed",
      ),
    ).toBe(false);
    expect(mocks.dismissToast).not.toHaveBeenCalled();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("uses the latest registry action while a toast remains visible", () => {
    mocks.config.current_llm_provider = null;
    mocks.config.current_llm_model = null;

    const view = render(<ToastNotifications />);

    act(() => vi.advanceTimersByTime(500));

    const options = mocks.message.mock.calls[0][1];

    mocks.currentTab = { type: "settings", state: { tab: "general" } };
    view.rerender(<ToastNotifications />);

    options.action.onClick();

    expect(mocks.updateSettingsTabState).toHaveBeenCalledWith(
      mocks.currentTab,
      { tab: "intelligence" },
    );
    expect(mocks.openNew).not.toHaveBeenCalled();
  });

  // Issue 906 : le bouton du toast lance toute la mise à jour, sans ouvrir
  // les Paramètres, et la progression remplace le bouton.
  it("runs the whole update from the toast button and shows its progress", async () => {
    const updateNow = vi.fn(async () => {});
    const initial = useUpdater.getState();
    useUpdater.setState({
      phase: "available",
      update: {
        version: "0.9.1",
        notes: null,
        date: null,
        installable: true,
        releaseUrl: "https://example.invalid/v0.9.1",
      },
      updateNow,
    });
    try {
      render(<ToastNotifications />);
      act(() => vi.advanceTimersByTime(500));

      const calls = mocks.message.mock.calls;
      const [description, options] = calls[calls.length - 1];
      expect(description).toBe("Version 0.9.1 is available");
      expect(options.action.label).toBe("Update");
      options.action.onClick();
      expect(updateNow).toHaveBeenCalledOnce();
      expect(mocks.openNew).not.toHaveBeenCalled();
      expect(mocks.updateSettingsTabState).not.toHaveBeenCalled();

      act(() => {
        useUpdater.setState({
          phase: "downloading",
          progress: { downloaded: 30, total: 100 },
        });
      });
      const loading = mocks.loading.mock.calls;
      expect(loading[loading.length - 1]?.[0]).toBe(
        "Downloading version 0.9.1… 30%",
      );
    } finally {
      useUpdater.setState(initial, true);
    }
  });
});
