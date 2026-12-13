import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HomeView, type HomeViewProps } from "./home-view";

import { DEFAULT_FOLDER_ICON } from "~/session/folder-icon";

function renderHome(overrides: Partial<HomeViewProps> = {}) {
  const props: HomeViewProps = {
    firstName: "Camille",
    recentNotes: [],
    onStart: vi.fn(),
    onOpenNote: vi.fn(),
    onExportNote: vi.fn(),
    onDeleteNote: vi.fn(),
    onSearch: vi.fn(),
    ...overrides,
  };
  render(<HomeView {...props} />);
  return props;
}

describe("HomeView", () => {
  afterEach(() => {
    cleanup();
  });

  it("salue l'utilisateur par son prénom, en serif 52px", () => {
    renderHome();
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("Hello Camille.");
    expect(heading.className).toContain("font-serif");
    expect(heading.className).toContain("text-[52px]");
    expect(heading.className).toContain("leading-[1.05]");
  });

  it("dit simplement bonjour sans prénom", () => {
    renderHome({ firstName: "" });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Hello.",
    );
  });

  it("le bouton Démarrer est le seul élément primary plein largeur", () => {
    const props = renderHome();
    const start = screen.getByRole("button", { name: /Start a meeting/ });
    expect(start.className).toContain("bg-primary");
    expect(start.className).toContain("w-full");
    expect(start.className).toContain("rounded-2xl");
    fireEvent.click(start);
    expect(props.onStart).toHaveBeenCalledTimes(1);
  });

  it("affiche le filigrane 茶 décoratif", () => {
    renderHome();
    const watermark = document.querySelector("[data-home-watermark]");
    expect(watermark?.textContent).toBe("茶");
    expect(watermark?.getAttribute("aria-hidden")).toBe("true");
    expect(watermark?.className).toContain("font-kanji");
    expect(watermark?.className).toContain("text-primary");
    expect(watermark?.className).toContain("opacity-[0.06]");
    expect(watermark?.className).toContain("text-[300px]");
  });

  // QA 0.8.0-3 : la ligne du bas dit où se fait le traitement, au lieu d'un
  // « serveur local » affiché en dur.
  describe("ligne du traitement", () => {
    const line = () => document.querySelector("[data-home-processing]");

    it("transcription sur ce poste, synthèse sur le serveur", () => {
      renderHome({
        processing: { transcription: "on_device", summary: true },
      });
      expect(line()?.textContent).toBe(
        "Transcription runs on this computer; summaries on your server",
      );
      expect(line()?.querySelector(".bg-primary")).toBeTruthy();
    });

    it("transcription sur ce poste, sans modèle de synthèse", () => {
      renderHome({
        processing: { transcription: "on_device", summary: false },
      });
      expect(line()?.textContent).toBe("Transcription runs on this computer");
    });

    it("transcription par un serveur : « votre serveur », pas « local »", () => {
      renderHome({ processing: { transcription: "server", summary: true } });
      expect(line()?.textContent).toBe(
        "Everything is processed on your server",
      );
      expect(screen.queryByText(/local server/)).toBeNull();
    });

    it("serveur de transcription sans modèle de synthèse", () => {
      renderHome({ processing: { transcription: "server", summary: false } });
      expect(line()?.textContent).toBe("Transcription runs on your server");
    });

    it("rien d'utilisable : ni pastille ni texte", () => {
      renderHome({ processing: { transcription: null, summary: true } });
      expect(line()).toBeNull();
      expect(document.querySelector("[data-home] .size-\\[7px\\]")).toBeNull();
    });

    it("pendant le chargement : rien à affirmer", () => {
      renderHome({
        processing: { transcription: null, summary: false, loading: true },
      });
      expect(line()).toBeNull();
    });
  });

  it.each([
    ["fuji", "藤"],
    ["enji", "紅"],
  ])("prend le filigrane de la palette %s : %s", (palette, kanji) => {
    document.documentElement.setAttribute("data-palette", palette);
    try {
      renderHome();
      const watermark = document.querySelector("[data-home-watermark]");
      expect(watermark?.textContent).toBe(kanji);
      expect(watermark?.getAttribute("aria-hidden")).toBe("true");
    } finally {
      document.documentElement.removeAttribute("data-palette");
    }
  });

  it("la capsule ne propose que « Rechercher une note » (Ctrl K)", () => {
    const props = renderHome();
    const capsule = screen.getByRole("group", { name: "Home capsule" });
    const buttons = capsule.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("Search a noteCtrl K");
    expect(buttons[0]?.getAttribute("aria-keyshortcuts")).toBe("Control+K");
    expect(capsule.className).toContain("shadow-capsule");
    expect(capsule.className).toContain("rounded-pill");
    fireEvent.click(buttons[0]!);
    expect(props.onSearch).toHaveBeenCalledTimes(1);
  });

  it("« Vos dossiers » se place sous Démarrer, masqué sans dossier", () => {
    renderHome();
    expect(screen.queryByRole("heading", { name: "Your folders" })).toBeNull();
    cleanup();

    const onOpenFolder = vi.fn();
    renderHome({
      onOpenFolder,
      folders: [
        {
          path: "Atlas",
          name: "Atlas",
          icon: DEFAULT_FOLDER_ICON,
          meetingCount: 2,
          lastMeetingAt: "2026-11-02T09:00:00",
          thread: null,
        },
      ],
    });
    const start = screen.getByRole("button", { name: /Start a meeting/ });
    const heading = screen.getByRole("heading", { name: "Your folders" });
    expect(
      start.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Atlas/ }));
    expect(onOpenFolder).toHaveBeenCalledWith("Atlas");
  });

  it("affiche ⌘ sur macOS", () => {
    renderHome({ os: "mac" });
    expect(
      screen.getByRole("button", { name: /Start a meeting/ }).textContent,
    ).toContain("⌘ N");
    expect(
      screen.getByRole("button", { name: /Search a note/ }).textContent,
    ).toContain("⌘ K");
  });
});

// Story 7 : bandeau tant que la transcription n'est pas prête.
describe("bandeau de l'accueil", () => {
  afterEach(cleanup);

  it("affiche le bandeau entre le titre et le bouton Démarrer", () => {
    const onAction = vi.fn();
    renderHome({ setupBanner: { reason: "no_transcription", onAction } });
    const banner = screen.getByRole("status");
    expect(banner.textContent).toContain(
      "you won't be able to record a meeting",
    );
    const order = [
      screen.getByRole("heading", { level: 1 }),
      banner,
      screen.getByRole("button", { name: /Start a meeting/ }),
    ];
    expect(
      order[0]!.compareDocumentPosition(order[1]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      order[1]!.compareDocumentPosition(order[2]!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Set up transcription" }),
    );
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("le réglage en cours n'a pas de bouton", () => {
    renderHome({ setupBanner: { reason: "tuning" } });
    expect(screen.getByRole("status").textContent).toContain(
      "Syntheo is tuning transcription for this computer",
    );
    expect(screen.getByRole("status").querySelector("button")).toBeNull();
  });

  it("n'affiche aucun bandeau sans raison", () => {
    renderHome({ setupBanner: null });
    expect(screen.queryByRole("status")).toBeNull();
  });

  // Issues 943 et 949 : rappel de la clé manquante, avec « Saisir la clé ».
  it.each([
    ["transcription_key_missing", "The transcription server needs a key"],
    ["synthesis_key_missing", "The summary server needs a key"],
  ] as const)("rappelle la clé manquante (%s)", (reason, text) => {
    const onAction = vi.fn();
    renderHome({ setupBanner: { reason, onAction } });
    expect(screen.getByRole("status").textContent).toContain(text);
    fireEvent.click(screen.getByRole("button", { name: "Enter the key" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});
