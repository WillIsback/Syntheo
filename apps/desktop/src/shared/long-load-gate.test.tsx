import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getStartupStatus = vi.hoisted(() => vi.fn());
const waitUntilReady = vi.hoisted(() => vi.fn());

vi.mock("@syntheo/plugin-db", () => ({
  getStartupStatus,
  waitUntilReady,
}));

// Vraie traduction (catalogues compilés) pour l'écran d'erreur.
vi.unmock("@lingui/react");
vi.unmock("@lingui/react/macro");

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(),
}));

const systemLanguages = vi.hoisted(() => ({
  value: ["en-US"] as string[] | "fails",
}));
const logDir = vi.hoisted(() => ({
  value: "/home/ada/.local/logs" as string | null,
}));
vi.mock("@tauri-apps/api/path", () => ({
  appLogDir: async () => {
    if (logDir.value === null) throw new Error("chemin illisible");
    return logDir.value;
  },
  join: async (...parts: string[]) => parts.join("/"),
}));
const catalogFails = vi.hoisted(() => ({ value: false }));
vi.mock("~/i18n/catalogs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/i18n/catalogs")>();
  return {
    ...actual,
    createI18n: (locale: Parameters<typeof actual.createI18n>[0]) =>
      catalogFails.value
        ? Promise.reject(new Error("catalogue illisible"))
        : actual.createI18n(locale),
  };
});
vi.mock("@syntheo/plugin-detect", () => ({
  commands: {
    getPreferredLanguages: async () => {
      if (systemLanguages.value === "fails") throw new Error("detect absent");
      return { status: "ok", data: systemLanguages.value };
    },
  },
}));

import { LONG_LOAD_SPLASH_DELAY_MS, LongLoadGate } from "./long-load-gate";

describe("LongLoadGate", () => {
  beforeEach(() => {
    systemLanguages.value = ["en-US"];
    logDir.value = "/home/ada/.local/logs";
    catalogFails.value = false;
    getStartupStatus.mockReset();
    getStartupStatus.mockResolvedValue({
      phase: "preparing_database",
      migrationCurrent: null,
      migrationTotal: null,
    });
    waitUntilReady.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("skips the splash when startup finishes before the delay", async () => {
    waitUntilReady.mockResolvedValue(undefined);
    const bootSplash = document.createElement("div");
    bootSplash.id = "boot-splash";
    document.body.append(bootSplash);

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("app")).toBeTruthy();
      expect(document.getElementById("boot-splash")).toBeNull();
    });
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("shows the reported migration progress after the delay", async () => {
    let resolveReady!: () => void;
    waitUntilReady.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveReady = resolve;
      }),
    );
    getStartupStatus.mockResolvedValue({
      phase: "migrating_database",
      migrationCurrent: 2,
      migrationTotal: 5,
    });
    vi.useFakeTimers();

    renderLongLoadGate();

    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
    expect(screen.queryByText("app")).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_LOAD_SPLASH_DELAY_MS);
    });
    // Le catalogue de démarrage se charge ensuite (import dynamique).
    await advanceUntil(() => screen.getByRole("status", { name: "Loading" }));
    expect(
      screen.getByText(
        "Migrating your local database (2 of 5). This may take a few minutes.",
      ),
    ).toBeTruthy();

    await act(async () => {
      resolveReady();
    });

    expect(screen.getByText("app")).toBeTruthy();
    expect(screen.queryByRole("status", { name: "Loading" })).toBeNull();
  });

  it("does not claim a migration while the database is only being checked", async () => {
    waitUntilReady.mockReturnValue(new Promise<void>(() => {}));
    vi.useFakeTimers();

    renderLongLoadGate();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_LOAD_SPLASH_DELAY_MS);
    });
    await advanceUntil(() =>
      screen.getByText(
        "Checking your local database. This is taking longer than expected.",
      ),
    );
    expect(screen.queryByText(/Migrating your local database/)).toBeNull();
  });

  // Revue de 0.8.0-3 (constat 15) : l'écran d'attente, monté avant le
  // réglage de langue, suit la langue du système, lecteur d'écran compris.
  it("shows the waiting screen in the system language", async () => {
    systemLanguages.value = ["fr-FR"];
    waitUntilReady.mockReturnValue(new Promise<void>(() => {}));
    getStartupStatus.mockResolvedValue({
      phase: "migrating_database",
      migrationCurrent: 3,
      migrationTotal: 7,
    });
    const bootSplash = document.createElement("div");
    bootSplash.id = "boot-splash";
    document.body.append(bootSplash);
    vi.useFakeTimers();

    renderLongLoadGate();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_LOAD_SPLASH_DELAY_MS);
    });
    const status = await advanceUntil(() =>
      screen.getByRole("status", { name: "Chargement" }),
    );
    expect(status.textContent).toMatch(/3 sur 7/);
    expect(document.body.textContent).not.toMatch(/Migrating|Loading/);
    expect(document.getElementById("boot-splash")).toBeNull();
  });

  it("keeps English on the waiting screen when the catalog cannot load", async () => {
    systemLanguages.value = ["fr-FR"];
    catalogFails.value = true;
    waitUntilReady.mockReturnValue(new Promise<void>(() => {}));
    vi.useFakeTimers();

    renderLongLoadGate();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(LONG_LOAD_SPLASH_DELAY_MS);
    });
    await advanceUntil(() => screen.getByRole("status", { name: "Loading" }));
    expect(
      screen.getByText(
        "Checking your local database. This is taking longer than expected.",
      ),
    ).toBeTruthy();
  });

  it("shows an update prompt when startup reports a newer schema", async () => {
    waitUntilReady.mockRejectedValue(
      new Error(
        "the database was created by a newer version of Syntheo: it requires migration 1",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo needs an update")).toBeTruthy();
    });
    expect(screen.queryByText("app")).toBeNull();
    expect(screen.queryByRole("button", { name: "Restart App" })).toBeNull();
  });

  // QA de 0.8.0-2 : réglages gérés invalides. Message traduit dans la
  // langue du système, qui nomme le fichier sans en montrer le contenu.
  it("names an invalid managed settings file in the system language", async () => {
    systemLanguages.value = ["fr-FR"];
    waitUntilReady.mockRejectedValue(
      new Error(
        "encountered unexpected or invalid data: invalid managed settings file",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo n'a pas pu démarrer")).toBeTruthy();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/managed_settings\.json/);
    expect(text).toMatch(
      /La politique d'administration de ce poste empêche Syntheo de démarrer/,
    );
    expect(text).toMatch(/service informatique/);
    expect(text).not.toMatch(/invalid data/);
    expect(
      screen.getByRole("button", { name: "Redémarrer l'application" }),
    ).toBeTruthy();
  });

  // Vérification de f84794c4 : catalogue illisible, textes anglais et non
  // une fenêtre blanche.
  it("falls back to English when the catalog cannot load", async () => {
    systemLanguages.value = ["fr-FR"];
    catalogFails.value = true;
    waitUntilReady.mockRejectedValue(
      new Error(
        "encountered unexpected or invalid data: invalid managed settings file",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo could not start")).toBeTruthy();
    });
    expect(document.body.textContent).toMatch(/managed_settings\.json/);
    expect(screen.getByRole("button", { name: "Restart App" })).toBeTruthy();
  });

  it("keeps the generic message in English for other startup errors", async () => {
    waitUntilReady.mockRejectedValue(new Error("disk I/O error"));

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo could not start")).toBeTruthy();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(
      /Your existing data was left unchanged\. Please restart the app\. If the problem continues, contact support\./,
    );
    expect(text).not.toMatch(/managed_settings|administration policy/);
    expect(screen.getByRole("button", { name: "Restart App" })).toBeTruthy();
  });

  // Issue 946 : politique machine remplacée par un lien ou une jonction.
  it("names the administration policy when its path is a link", async () => {
    systemLanguages.value = ["fr-FR"];
    waitUntilReady.mockRejectedValue(
      new Error(
        "encountered unexpected or invalid data: machine managed settings path is a link or not a file",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo n'a pas pu démarrer")).toBeTruthy();
    });
    const text = document.body.textContent ?? "";
    expect(text).toMatch(
      /La politique d'administration de ce poste empêche Syntheo de démarrer/,
    );
    expect(text).toMatch(/service informatique/);
    expect(text).not.toMatch(
      /not a file|Vos données existantes n'ont pas été modifiées\. Redémarrez/,
    );
  });

  it("names the administration policy in English on an English system", async () => {
    waitUntilReady.mockRejectedValue(
      new Error(
        "encountered unexpected or invalid data: machine managed settings path is a link or not a file",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(
        screen.getByText(
          /The administration policy on this computer prevents Syntheo from starting/,
        ),
      ).toBeTruthy();
    });
    expect(document.body.textContent).toMatch(/IT department/);
  });

  // Issue 946 : le journal est nommé pour tout échec de démarrage.
  it("shows the log file path for any startup failure", async () => {
    waitUntilReady.mockRejectedValue(new Error("disk I/O error"));

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("/home/ada/.local/logs/app.log")).toBeTruthy();
    });
    expect(document.body.textContent).toMatch(/Log file:/);
  });

  // Issue 958 : `* { user-select: none }` (globals.css, @layer base) vaut
  // pour chaque élément ; un `select-text` sur le parent ne descend pas au
  // chemin. Il faut `select-text` sur l'élément ou `select-text-deep` au-dessus.
  // Le glisser de la fenêtre est aussi coupé sur ce texte.
  it("lets the log file path itself be selected, without dragging the window", async () => {
    waitUntilReady.mockRejectedValue(new Error("disk I/O error"));

    renderLongLoadGate();

    const path = await screen.findByText("/home/ada/.local/logs/app.log");
    const selectable =
      path.classList.contains("select-text") ||
      path.closest(".select-text-deep") !== null;
    expect(selectable).toBe(true);
    expect(
      path
        .closest("[data-tauri-drag-region]")
        ?.getAttribute("data-tauri-drag-region"),
    ).toBe("false");
  });

  it("shows the log file path in the system language", async () => {
    systemLanguages.value = ["fr-FR"];
    waitUntilReady.mockRejectedValue(
      new Error(
        "the database was created by a newer version of Syntheo: it requires migration 1",
      ),
    );

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("/home/ada/.local/logs/app.log")).toBeTruthy();
    });
    expect(document.body.textContent).toMatch(/Journal\u00a0:/);
  });

  it("keeps the error screen when the log folder cannot be read", async () => {
    logDir.value = null;
    waitUntilReady.mockRejectedValue(new Error("disk I/O error"));

    renderLongLoadGate();

    await waitFor(() => {
      expect(screen.getByText("Syntheo could not start")).toBeTruthy();
    });
    expect(document.body.textContent).not.toMatch(/Log file/);
  });

  // Issue 946 : langues du système illisibles par le greffon, la langue du
  // navigateur intégré (celle du système) sert de repli.
  it.each([[[]], ["fails"]] as const)(
    "falls back to the webview language when system languages are %j",
    async (languages) => {
      systemLanguages.value = languages === "fails" ? "fails" : [...languages];
      vi.stubGlobal("navigator", {
        ...navigator,
        language: "fr-FR",
        languages: ["fr-FR", "en-US"],
      });
      waitUntilReady.mockRejectedValue(new Error("disk I/O error"));

      renderLongLoadGate();

      await waitFor(() => {
        expect(screen.getByText("Syntheo n'a pas pu démarrer")).toBeTruthy();
      });
    },
  );
});

// Sous horloge factice, React Query planifie ses notifications par
// setTimeout : on avance le temps jusqu'à ce que le catalogue de démarrage
// (import dynamique) soit chargé et l'écran affiché.
async function advanceUntil<T>(find: () => T): Promise<T> {
  return vi.waitFor(async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    return find();
  });
}

function renderLongLoadGate() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: Infinity,
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <LongLoadGate>
        <div>app</div>
      </LongLoadGate>
    </QueryClientProvider>,
  );
}

// Build de production : la macro Lingui ne garde que l'identifiant du
// message. Le repli doit donc porter le catalogue anglais, sinon il
// afficherait l'identifiant au lieu du texte.
describe("fallbackI18n", () => {
  it("translates id-only messages in English", async () => {
    const { fallbackI18n } = await import("./long-load-gate");
    const { messages } = await import("~/i18n/locales/en/messages");
    const text =
      "Checking your local database. This is taking longer than expected.";
    const id = Object.entries(messages).find(
      ([, value]) => Array.isArray(value) && value.join("") === text,
    )?.[0];
    expect(id).toBeTruthy();
    expect(fallbackI18n()._({ id: id! })).toBe(text);
  });
});
