import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@syntheo/ui/components/ui/tooltip";

import { TitleInput } from "./title-input";

const hoisted = vi.hoisted(() => ({
  clearLiveTitle: vi.fn(),
  markLiveTitlePersisted: vi.fn(),
  setStoreTitle: vi.fn((_title?: string) => Promise.resolve()),
  setLiveTitle: vi.fn(),
  storeTitle: "Untitled" as string | undefined,
}));

vi.mock("usehooks-ts", () => ({
  useResizeObserver: vi.fn(),
}));

vi.mock("~/ai/hooks", () => ({
  useTitleGenerating: () => false,
}));

vi.mock("~/session/queries", () => ({
  useSession: () => ({ title: hoisted.storeTitle }),
  useUpdateSession: () => (changes: { title?: string }) =>
    hoisted.setStoreTitle(changes.title),
}));

vi.mock("~/store/zustand/live-title", () => ({
  useLiveTitle: (
    selector: (state: {
      clearTitle: typeof hoisted.clearLiveTitle;
      markTitlePersisted: typeof hoisted.markLiveTitlePersisted;
      setTitle: typeof hoisted.setLiveTitle;
    }) => unknown,
  ) =>
    selector({
      clearTitle: hoisted.clearLiveTitle,
      markTitlePersisted: hoisted.markLiveTitlePersisted,
      setTitle: hoisted.setLiveTitle,
    }),
}));

const renderTitleInput = (
  props: Partial<ComponentProps<typeof TitleInput>> = {},
) =>
  render(
    <TooltipProvider>
      <TitleInput
        tab={{
          active: true,
          id: "session-1",
          pinned: false,
          slotId: "slot-1",
          state: { autoStart: null, view: null },
          type: "sessions",
        }}
        {...props}
      />
    </TooltipProvider>,
  );

// Issue 995 : arrivé par Tab dans le titre (texte sélectionné), Entrée
// vidait le titre en base : la coupe se faisait au début de la sélection,
// et la suite, c'est-à-dire tout le titre, partait vers la note sans y
// arriver. Avec une sélection, Entrée ne retire rien et passe dans la
// note. Sans sélection, la suite du titre n'est retirée que si elle peut
// être envoyée en tête de la note.
describe("Entrée dans le titre", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.storeTitle = "Réunion budget";
  });

  afterEach(() => {
    cleanup();
  });

  function enter(input: HTMLElement, start: number, end: number) {
    act(() => {
      (input as HTMLInputElement).setSelectionRange(start, end);
      fireEvent.keyDown(input, { key: "Enter" });
    });
  }

  it("avec tout le titre sélectionné, ne vide rien et passe dans la note", async () => {
    const onFocusEditorAtStart = vi.fn();
    const onTransferContentToEditor = vi.fn();
    renderTitleInput({ onFocusEditorAtStart, onTransferContentToEditor });
    const input = screen.getByDisplayValue("Réunion budget");
    input.focus();

    enter(input, 0, "Réunion budget".length);

    await waitFor(() => expect(onFocusEditorAtStart).toHaveBeenCalled());
    expect(onTransferContentToEditor).not.toHaveBeenCalled();
    expect(hoisted.setStoreTitle).not.toHaveBeenCalledWith("");
    expect(hoisted.setLiveTitle).not.toHaveBeenCalledWith("session-1", "");
    expect((input as HTMLInputElement).value).toBe("Réunion budget");
  });

  it("sans moyen d'envoyer la suite, ne coupe pas le titre", async () => {
    const onFocusEditorAtStart = vi.fn();
    renderTitleInput({ onFocusEditorAtStart });
    const input = screen.getByDisplayValue("Réunion budget");
    input.focus();

    enter(input, 7, 7);

    await waitFor(() => expect(onFocusEditorAtStart).toHaveBeenCalled());
    expect(hoisted.setStoreTitle).not.toHaveBeenCalledWith("Réunion");
    expect((input as HTMLInputElement).value).toBe("Réunion budget");
  });

  it("au curseur, garde le début et envoie la suite en tête de la note", async () => {
    const onFocusEditorAtStart = vi.fn();
    const onTransferContentToEditor = vi.fn();
    renderTitleInput({ onFocusEditorAtStart, onTransferContentToEditor });
    const input = screen.getByDisplayValue("Réunion budget");
    input.focus();

    enter(input, 7, 7);

    expect(hoisted.setStoreTitle).toHaveBeenCalledWith("Réunion");
    await waitFor(() =>
      expect(onTransferContentToEditor).toHaveBeenCalledWith(" budget", {
        onUndo: expect.any(Function),
        onRedo: expect.any(Function),
      }),
    );
  });

  // QA 0.10.0-14 : une suite faite seulement de blancs laissait le focus
  // dans le titre.
  it("avec une suite faite seulement de blancs, passe au début de la note", async () => {
    hoisted.storeTitle = "Réunion   ";
    const onFocusEditorAtStart = vi.fn();
    const onTransferContentToEditor = vi.fn();
    renderTitleInput({ onFocusEditorAtStart, onTransferContentToEditor });
    const input = screen.getByDisplayValue("Réunion", { exact: false });
    input.focus();

    enter(input, 7, 7);

    await waitFor(() => expect(onFocusEditorAtStart).toHaveBeenCalled());
    expect(onTransferContentToEditor).not.toHaveBeenCalled();
  });

  // Maj+Tab dans le titre garde le comportement natif : élément précédent.
  it("Maj+Tab ne passe pas dans la note", async () => {
    const onFocusEditorAtStart = vi.fn();
    renderTitleInput({ onFocusEditorAtStart });
    const input = screen.getByDisplayValue("Réunion budget");
    input.focus();

    const notPrevented = fireEvent.keyDown(input, {
      key: "Tab",
      shiftKey: true,
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(notPrevented).toBe(true);
    expect(onFocusEditorAtStart).not.toHaveBeenCalled();
  });
});
