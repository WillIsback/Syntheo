import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildSearchFolders } from "~/search/unified/rank";
import type { SearchCatalog, SearchNote } from "~/search/unified/types";

const mocks = vi.hoisted(() => ({
  openCurrent: vi.fn(),
  openNew: vi.fn(),
  onOpenChange: vi.fn(),
  createNewNote: vi.fn(),
  setSelectedPath: vi.fn(),
  folderPaths: [] as string[],
  notes: [] as Array<{
    shareId: string;
    sessionId: string;
    title: string;
    publishedAt: string;
    manageAccess: boolean;
  }>,
  catalog: {
    notes: [],
    folders: [],
    contacts: [],
  } as SearchCatalog,
  search: vi.fn(),
  createSession: vi.fn(),
  askFolder: vi.fn(),
  live: {
    status: "inactive",
    sessionId: null as string | null,
    pause: null as { sessionId: string; phase: string } | null,
  },
  requestMainListenerControl: vi.fn(),
}));

vi.mock("~/stt/contexts", () => ({
  useListener: (selector: (state: { live: typeof mocks.live }) => unknown) =>
    selector({ live: mocks.live }),
}));

vi.mock("~/stt/window-control", () => ({
  requestMainListenerControl: mocks.requestMainListenerControl,
}));

vi.mock("~/settings/team/mirror", () => ({
  useMyWorkspacesWithMirror: () => ({ data: [], isLoading: false }),
}));

vi.mock("~/session/queries", () => ({
  createSession: mocks.createSession,
}));

// Le catalogue (requêtes vives) et l'index plein texte sont simulés ; le
// classement, lui, est le vrai, commun à la palette et aux mentions.
vi.mock("~/search/unified/catalog", () => ({
  useSearchCatalog: () => mocks.catalog,
}));

vi.mock("~/search/contexts/engine", () => ({
  useSearchEngine: () => ({ search: mocks.search }),
}));

vi.mock("~/chat/ask-folder", () => ({
  askFolder: mocks.askFolder,
}));

vi.mock("~/shared/useNewNote", () => ({
  useNewNote: () => mocks.createNewNote,
}));

vi.mock("~/folders/selection", () => ({
  useFolderSelection: {
    getState: () => ({ setSelectedPath: mocks.setSelectedPath }),
  },
}));

vi.mock("~/shared-notes/cache", () => ({
  useDurableSharedNotes: () => mocks.notes,
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (
    selector: (state: {
      openCurrent: typeof mocks.openCurrent;
      openNew: typeof mocks.openNew;
      recentlyOpenedSessionIds: string[];
    }) => unknown,
  ) =>
    selector({
      openCurrent: mocks.openCurrent,
      openNew: mocks.openNew,
      recentlyOpenedSessionIds: [],
    }),
}));

import { closeNoteDialog, OpenNoteDialog } from "./open-note-dialog";

function setCatalog(notes: SearchNote[], folderPaths: string[] = []) {
  mocks.catalog = {
    notes,
    folders: buildSearchFolders(folderPaths, notes),
    contacts: [],
  };
}

// Issue 818 : quand la liste change palette ouverte (une réunion importée
// s'insère en tête), la surbrillance revient sur le premier résultat, et
// Entrée ouvre l'élément en surbrillance.
describe("surbrillance de la palette quand la liste change", () => {
  const older: SearchNote = {
    id: "ancienne",
    title: "Point budget",
    createdAt: "2026-11-02T09:00:00Z",
    folderPath: "",
  };
  const imported: SearchNote = {
    id: "importee",
    title: "Point budget importé",
    createdAt: "2026-12-13T09:00:00Z",
    folderPath: "",
  };
  const selected = () =>
    screen
      .getAllByRole("option")
      .find((option) => option.getAttribute("aria-selected") === "true")
      ?.getAttribute("data-value");
  const firstOption = () =>
    screen.getAllByRole("option")[0]?.getAttribute("data-value");

  beforeEach(() => {
    vi.clearAllMocks();
    setCatalog([older]);
    mocks.search.mockResolvedValue([]);
    mocks.live = { status: "inactive", sessionId: null, pause: null };
    closeNoteDialog();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(cleanup);

  it("revient sur le premier résultat et l'ouvre par Entrée", () => {
    const view = render(
      <OpenNoteDialog open onOpenChange={mocks.onOpenChange} />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "budget" },
    });
    expect(selected()).toBe("note-ancienne");

    setCatalog([imported, older]);
    view.rerender(<OpenNoteDialog open onOpenChange={mocks.onOpenChange} />);

    expect(firstOption()).toBe("note-importee");
    expect(selected()).toBe("note-importee");

    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" });
    expect(mocks.openCurrent).toHaveBeenCalledWith({
      type: "sessions",
      id: "importee",
    });
  });

  it("garde la surbrillance choisie au clavier tant que la liste ne change pas", () => {
    setCatalog([imported, older]);
    const view = render(
      <OpenNoteDialog open onOpenChange={mocks.onOpenChange} />,
    );
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "budget" },
    });
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "ArrowDown" });
    expect(selected()).toBe("note-ancienne");

    view.rerender(<OpenNoteDialog open onOpenChange={mocks.onOpenChange} />);

    expect(selected()).toBe("note-ancienne");
  });
});
