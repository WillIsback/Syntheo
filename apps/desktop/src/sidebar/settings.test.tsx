import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  currentTab: { type: "settings", state: { tab: "app" } } as {
    type: "settings";
    state: { tab?: string };
  } | null,
  tabs: [] as Array<{
    active: boolean;
    pinned: boolean;
    slotId: string;
    type: "templates";
    state: {
      showHomepage: boolean;
      isWebMode: boolean;
      selectedMineId: string | null;
      selectedWebIndex: number | null;
    };
  }>,
  openNew: vi.fn(),
  select: vi.fn(),
  transitionChatMode: vi.fn(),
  updateSettingsTabState: vi.fn(),
  updateTemplatesTabState: vi.fn(),
  workspaces: [] as Array<{ workspaceId: string }> | undefined,
  workspacesLoading: false,
  serverStates: {
    stt: { status: "failed", failure: { ok: false, reason: "unreachable" } },
    llm: { status: "connected", latencyMs: 84, protocol: "openai", models: [] },
  } as Record<string, unknown>,
  llmDisabled: false,
  config: {
    current_stt_provider: "local" as string | null,
    current_stt_model: "model" as string | null,
    stt_on_device: false as boolean,
  },
  onDevice: null as unknown,
  commissioning: null as unknown,
  onDeviceLoading: false,
  commissioningLoading: false,
}));

const lingui = vi.hoisted(() => {
  const t = (
    input: TemplateStringsArray | { message?: string } | string,
    ...values: unknown[]
  ) => {
    if (Array.isArray(input)) {
      return input.reduce(
        (message, part, index) =>
          `${message}${part}${index < values.length ? String(values[index]) : ""}`,
        "",
      );
    }

    if (typeof input === "string") {
      return input;
    }

    if ("message" in input) {
      return input.message ?? "";
    }

    return "";
  };

  return { t };
});

vi.mock("@lingui/react/macro", () => ({
  Trans: ({
    children,
    id,
    message,
  }: {
    children?: ReactNode;
    id?: string;
    message?: string;
  }) => <>{children ?? message ?? id}</>,
  useLingui: () => ({
    _: lingui.t,
    t: lingui.t,
  }),
}));

vi.mock("./custom-sidebar-header", () => ({
  CustomSidebarHeader: () => <div />,
}));

vi.mock("~/shared/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/shared/config")>()),
  useConfigValues: () => mocks.config,
}));

vi.mock("~/stt/useSTTConnection", () => ({
  useSTTConnection: () => ({
    serverConn:
      mocks.config.current_stt_provider && mocks.config.current_stt_model
        ? { provider: mocks.config.current_stt_provider }
        : null,
    // Comme useSTTConnection : l'état du poste ne compte que s'il est choisi.
    isLoading: !!mocks.config.stt_on_device && mocks.onDeviceLoading,
  }),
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

vi.mock("~/settings/ai/shared/server-connection", () => ({
  useServerConnection: (kind: string) => ({
    // Une clé enregistrée : un refus est une clé refusée (issue 945).
    apiKey: "sk-cle-fictive",
    state: mocks.serverStates[kind],
    disabled: kind === "llm" && mocks.llmDisabled,
  }),
}));

vi.mock("~/settings/team/mirror", () => ({
  useMyWorkspacesWithMirror: () => ({
    data: mocks.workspaces,
    isLoading: mocks.workspacesLoading,
    isPending: mocks.workspacesLoading,
  }),
}));

vi.mock("~/store/zustand/tabs", () => {
  const getState = () => ({
    currentTab: mocks.currentTab,
    tabs: mocks.tabs,
    openNew: mocks.openNew,
    select: mocks.select,
    transitionChatMode: mocks.transitionChatMode,
    updateSettingsTabState: mocks.updateSettingsTabState,
    updateTemplatesTabState: mocks.updateTemplatesTabState,
  });
  const useTabs = Object.assign(
    (selector: (state: unknown) => unknown) => selector(getState()),
    { getState },
  );

  return {
    useTabs,
  };
});

import { SettingsNav } from "./settings";

import { useSettingFocus } from "~/settings/setting-focus";

describe("SettingsNav", () => {
  afterEach(cleanup);

  beforeEach(() => {
    mocks.config = {
      current_stt_provider: "local",
      current_stt_model: "model",
      stt_on_device: false,
    };
    mocks.onDevice = null;
    mocks.commissioning = null;
    mocks.onDeviceLoading = false;
    mocks.commissioningLoading = false;
    mocks.serverStates = {
      stt: { status: "failed", failure: { ok: false, reason: "unreachable" } },
      llm: {
        status: "connected",
        latencyMs: 84,
        protocol: "openai",
        models: [],
      },
    };
    mocks.llmDisabled = false;
    mocks.currentTab = { type: "settings", state: { tab: "app" } };
    mocks.tabs = [];
    mocks.openNew.mockClear();
    mocks.select.mockClear();
    mocks.transitionChatMode.mockClear();
    mocks.updateSettingsTabState.mockClear();
    mocks.updateTemplatesTabState.mockClear();
    mocks.workspaces = [];
    mocks.workspacesLoading = false;
  });

  const openedSettingsTab = () =>
    mocks.updateSettingsTabState.mock.lastCall?.[1] as
      | { tab: string }
      | undefined;
  it("shows the four groups of the redesign, then a folded Advanced group", () => {
    render(<SettingsNav />);

    const headings = screen
      .getAllByText(/^(Me|My servers|Writing|My meetings|Advanced)$/)
      .map((element) => element.textContent);
    expect(headings).toEqual([
      "Me",
      "My servers",
      "Writing",
      "My meetings",
      "Advanced",
    ]);
    for (const label of [
      "Profile",
      "Appearance",
      "Notifications",
      "Dictation",
      "Dictionary",
      "Templates",
      "Meetings",
      "Folders",
      "Contacts",
    ]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: /^Transcription/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Synthesis/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Permissions" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Calendar" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Advanced" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });

  it("no longer offers Insights, even via search", () => {
    render(<SettingsNav />);

    fireEvent.change(screen.getByPlaceholderText("Search settings"), {
      target: { value: "insights" },
    });

    expect(screen.queryByRole("button", { name: /Insights/ })).toBeNull();
    expect(screen.getByText("No setting matches “insights”.")).toBeTruthy();
  });

  it("marks the current page and the servers' status", () => {
    mocks.currentTab = { type: "settings", state: { tab: "transcription" } };
    render(<SettingsNav />);

    const transcription = screen.getByRole("button", {
      name: /^Transcription/,
    });
    expect(transcription.getAttribute("aria-current")).toBe("page");
    expect(transcription.textContent).toContain("Transcription · unreachable");
    expect(
      screen.getByRole("button", { name: /^Synthesis/ }).textContent,
    ).toContain("Synthesis · connected");

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · unreachable");
    expect(footer.textContent).toContain("Synthesis · connected");
  });

  // Passe QA 0.8.1-1 (issue 713) : une clé refusée n'est pas « injoignable ».
  it("tells a refused key and an invalid address apart from an unreachable server", () => {
    mocks.serverStates = {
      stt: { status: "failed", failure: { ok: false, reason: "unauthorized" } },
      llm: {
        status: "failed",
        failure: { ok: false, reason: "invalid_url", message: "x" },
      },
    };
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · key refused");
    expect(footer.textContent).toContain("Synthesis · invalid address");
    expect(footer.textContent).not.toContain("unreachable");
  });

  // Issue 786 : une route absente ou une erreur du serveur n'est pas
  // « injoignable » ; la barre d'état reprend la raison de la carte.
  it("tells a missing route and a server error apart from an unreachable server", () => {
    mocks.serverStates = {
      stt: { status: "failed", failure: { ok: false, reason: "not_found" } },
      llm: {
        status: "failed",
        failure: { ok: false, reason: "server_error", status: 503 },
      },
    };
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · route not found");
    expect(footer.textContent).toContain("Synthesis · server error");
    expect(footer.textContent).not.toContain("unreachable");
  });

  // Issue 707 : synthèse désactivée par réglage géré (intelligence_disabled),
  // aucune sonde ne part ; le menu le dit au lieu de « non testée ».
  it("shows the synthesis as disabled when the administrator turned it off", () => {
    mocks.llmDisabled = true;
    mocks.serverStates = { ...mocks.serverStates, llm: { status: "untested" } };
    render(<SettingsNav />);

    expect(
      screen.getByRole("button", { name: /^Synthesis/ }).textContent,
    ).toContain("Synthesis · disabled");
    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Synthesis · disabled");
    expect(footer.textContent).not.toContain("Synthesis · not tested");
  });

  // QA de 0.8.0-2 (William) : « Sur ce poste » prêt, aucun serveur.
  it("shows this computer as the active transcription source", () => {
    mocks.config = {
      current_stt_provider: null,
      current_stt_model: null,
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "unconfigured" };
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
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · on this computer");
    expect(footer.textContent).not.toContain("no server");
    expect(
      screen.getByRole("button", { name: /^Transcription/ }).textContent,
    ).toContain("Transcription · on this computer");
  });

  it("says this computer is not ready when it is chosen but not measured", () => {
    mocks.config = {
      current_stt_provider: null,
      current_stt_model: null,
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "unconfigured" };
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = { profile: null, measures: [], measuredAt: 1 };
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain(
      "Transcription · this computer is not ready",
    );
  });

  // Issue 763 : modèles d'une autre version, l'état dit la mise à jour.
  it("says the models need an update when they come from another version", () => {
    mocks.config = {
      current_stt_provider: null,
      current_stt_model: null,
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "unconfigured" };
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: {
        kind: "partial",
        presentBytes: 5,
        totalBytes: 10,
        resumable: false,
      },
      downloadable: true,
    };
    mocks.commissioning = null;
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain(
      "Transcription · models need an update",
    );
    expect(footer.textContent).not.toContain("not ready");

    // La ligne mène à « Mettre à jour les modèles », comme le toast.
    useSettingFocus.getState().clear();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Transcription · models need an update",
      }),
    );
    expect(useSettingFocus.getState().pending).toBe("stt-on-device-module");
    expect(openedSettingsTab()).toEqual({ tab: "transcription" });

    // Hors des paramètres : un nouvel onglet Paramètres › Transcription.
    cleanup();
    mocks.currentTab = null;
    render(<SettingsNav />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Transcription · models need an update",
      }),
    );
    expect(mocks.openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "transcription" },
    });
  });

  // Revue de 8d988afd : même avec un serveur configuré, la case cochée
  // décide.
  it("keeps this computer not ready even with a configured server", () => {
    mocks.config = {
      current_stt_provider: "local",
      current_stt_model: "model",
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "connected", latencyMs: 10, models: [] };
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = { profile: null, measures: [], measuredAt: 1 };
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain(
      "Transcription · this computer is not ready",
    );
  });

  it("shows no red status while the measurement loads", () => {
    mocks.config = {
      current_stt_provider: null,
      current_stt_model: null,
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "unconfigured" };
    mocks.onDevice = {
      allowed: true,
      companion: true,
      models: { kind: "installed", totalBytes: 1 },
      downloadable: true,
    };
    mocks.commissioning = undefined;
    mocks.commissioningLoading = true;
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · checking…");
    expect(footer.textContent).not.toContain("not ready");
  });

  it("shows no red status while the state of this computer loads", () => {
    mocks.config = {
      current_stt_provider: null,
      current_stt_model: null,
      stt_on_device: true,
    };
    mocks.serverStates.stt = { status: "unconfigured" };
    mocks.onDeviceLoading = true;
    render(<SettingsNav />);

    const footer = screen.getByRole("status", { name: "Server status" });
    expect(footer.textContent).toContain("Transcription · checking…");
    expect(footer.textContent).not.toContain("not ready");
    expect(footer.textContent).not.toContain("no server");
  });

  it.each([
    ["Profile", "app"],
    ["Synthesis", "intelligence"],
    ["Dictionary", "dictionary"],
    ["Meetings", "meetings"],
  ])("opens %s inside settings", (label, tab) => {
    render(<SettingsNav />);

    fireEvent.click(
      screen.getByRole("button", { name: new RegExp(`^${label}`) }),
    );

    expect(mocks.updateSettingsTabState).toHaveBeenCalledWith(
      mocks.currentTab,
      { tab },
    );
  });

  it("unfolds Advanced to reach the remaining settings", () => {
    render(<SettingsNav />);

    fireEvent.click(screen.getByRole("button", { name: "Advanced" }));
    fireEvent.click(screen.getByRole("button", { name: "Permissions" }));
    expect(openedSettingsTab()).toEqual({ tab: "permissions" });

    fireEvent.click(screen.getByRole("button", { name: /Automations/ }));
    expect(mocks.openNew).toHaveBeenCalledWith({ type: "automations" });
  });

  it("keeps Advanced open when one of its pages is shown", () => {
    mocks.currentTab = { type: "settings", state: { tab: "developers" } };
    render(<SettingsNav />);

    expect(
      screen
        .getByRole("button", { name: "Developers" })
        .getAttribute("aria-current"),
    ).toBe("page");
  });

  it.each([
    ["Folders", "folders"],
    ["Templates", "templates"],
  ])("opens the %s workspace in a new tab", (label, type) => {
    render(<SettingsNav />);

    fireEvent.click(screen.getByRole("button", { name: label }));

    expect(mocks.openNew).toHaveBeenCalledWith({ type });
  });

  // Issue 373 : le champ cherche dans le même index que la palette.
  describe("champ « Rechercher un paramètre »", () => {
    const input = () => screen.getByPlaceholderText("Search settings");
    const search = (value: string) =>
      fireEvent.change(input(), { target: { value } });
    const results = () =>
      screen.getAllByRole("listitem").map((item) => item.textContent ?? "");

    beforeEach(() => {
      useSettingFocus.getState().clear();
    });

    it("trouve les pages par leur nom ou leur groupe", () => {
      render(<SettingsNav />);

      search("my meetings");
      expect(results()).toEqual(
        expect.arrayContaining([
          expect.stringContaining("Templates"),
          expect.stringContaining("Meetings"),
        ]),
      );

      search("develop");
      expect(
        screen.getByRole("button", { name: /^DevelopersAdvanced/ }),
      ).toBeTruthy();
    });

    it("trouve chaque réglage, sans tenir compte des accents", () => {
      render(<SettingsNav />);

      search("dàrk");

      expect(screen.getByText("1 result")).toBeTruthy();
      expect(results()).toEqual(["ThemeAppearance"]);
    });

    it("remplace les groupes de la colonne par les résultats", () => {
      render(<SettingsNav />);

      search("audio");

      expect(screen.queryByText("My servers")).toBeNull();
      expect(results()).toContain("MicrophoneMeetings › Audio");
    });

    it("ouvre la page et demande l'arrivée sur le réglage", () => {
      render(<SettingsNav />);

      search("timezone");
      fireEvent.click(screen.getByRole("button", { name: /^Timezone/ }));

      expect(useSettingFocus.getState().pending).toBe("timezone");
      expect(openedSettingsTab()).toEqual({ tab: "app" });
    });

    it("Entrée ouvre le premier résultat, ↓ entre dans la liste", () => {
      render(<SettingsNav />);

      search("palette");
      fireEvent.keyDown(input(), { key: "ArrowDown" });
      expect(document.activeElement?.textContent).toContain("Palette");

      fireEvent.keyDown(input(), { key: "Enter" });
      expect(useSettingFocus.getState().pending).toBe("palette");
      expect(openedSettingsTab()).toEqual({ tab: "appearance" });
    });

    it("conseille quand rien ne correspond", () => {
      render(<SettingsNav />);

      search("zzzzzz");

      expect(screen.getByText("No setting matches “zzzzzz”.")).toBeTruthy();
      expect(
        screen.getByText("Check the spelling, or try a shorter word."),
      ).toBeTruthy();
    });

    it.each([
      [
        "the clear button",
        () => {
          fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
        },
      ],
      [
        "Escape",
        () => {
          fireEvent.keyDown(input(), { key: "Escape" });
        },
      ],
    ])("restores the full list when search is cleared with %s", (_, clear) => {
      render(<SettingsNav />);

      search("audio");
      expect(screen.queryByText("My servers")).toBeNull();

      clear();

      expect(screen.getByText("My servers")).toBeTruthy();
      expect(screen.queryByText(/^\d+ results?$/)).toBeNull();
    });
  });
});
