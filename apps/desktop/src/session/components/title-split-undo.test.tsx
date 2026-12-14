import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { redo, undo } from "prosemirror-history";
import { type ComponentProps } from "react";
import { createRef } from "react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { NoteEditor, type NoteEditorRef } from "@syntheo/editor/note";
import { TooltipProvider } from "@syntheo/ui/components/ui/tooltip";

import { TitleInput } from "./title-input";

const hoisted = vi.hoisted(() => ({
  clearLiveTitle: vi.fn(),
  markLiveTitlePersisted: vi.fn(),
  setStoreTitle: vi.fn((_title?: string) => Promise.resolve()),
  setLiveTitle: vi.fn(),
  storeTitle: "Untitled" as string | undefined,
}));

vi.mock("usehooks-ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("usehooks-ts")>()),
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

// Issue 995 (QA 0.10.0-14) : titre « Réunion budget », Entrée après
// « Réunion », puis Ctrl+Z dans la note : le paragraphe « budget » partait,
// mais le titre restait « Réunion », et « budget » était perdu. Ce Ctrl+Z
// rétablit le titre entier, Ctrl+Maj+Z refait la coupure, sauf si le
// titre a été modifié entre-temps.

beforeAll(() => {
  const empty = () => ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator],
  });
  const rect = () => new DOMRect(0, 0, 0, 0);
  for (const proto of [Element.prototype, Range.prototype]) {
    Object.assign(proto, {
      getClientRects:
        (proto as { getClientRects?: unknown }).getClientRects ?? empty,
      getBoundingClientRect:
        (proto as { getBoundingClientRect?: unknown }).getBoundingClientRect ??
        rect,
    });
  }
});

describe("annuler la coupure du titre depuis la note", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hoisted.storeTitle = "Réunion budget";
    hoisted.setStoreTitle.mockImplementation((title?: string) => {
      hoisted.storeTitle = title;
      return Promise.resolve();
    });
  });

  afterEach(() => {
    cleanup();
  });

  async function setup() {
    const editorRef = createRef<NoteEditorRef>();
    let ready = false;
    render(
      <NoteEditor
        ref={editorRef}
        initialContent={{
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "Première ligne" }],
            },
          ],
        }}
        onViewReady={() => {
          ready = true;
        }}
      />,
    );
    await waitFor(() => expect(ready).toBe(true));
    renderTitleInput({
      onFocusEditorAtStart: () => editorRef.current?.commands.focusAtStart(),
      onTransferContentToEditor: (content, onUndoRedo) =>
        editorRef.current?.commands.insertAtStartAndFocus(content, onUndoRedo),
    });
    const view = editorRef.current!.view!;
    const input = screen.getByDisplayValue(
      "Réunion budget",
    ) as HTMLInputElement;
    input.focus();
    act(() => {
      input.setSelectionRange(7, 7);
      fireEvent.keyDown(input, { key: "Enter" });
    });
    await waitFor(() =>
      expect(view.state.doc.firstChild?.textContent).toBe("budget"),
    );
    await waitFor(() => expect(input.value).toBe("Réunion"));
    return { view, input };
  }

  it("Ctrl+Z dans la note rétablit le titre entier, Ctrl+Maj+Z refait la coupure", async () => {
    const { view, input } = await setup();

    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(view.state.doc.textContent).toBe("Première ligne");
    await waitFor(() => expect(input.value).toBe("Réunion budget"));
    expect(hoisted.setStoreTitle).toHaveBeenLastCalledWith("Réunion budget");

    act(() => {
      redo(view.state, view.dispatch);
    });

    expect(view.state.doc.firstChild?.textContent).toBe("budget");
    await waitFor(() => expect(input.value).toBe("Réunion"));
    expect(hoisted.setStoreTitle).toHaveBeenLastCalledWith("Réunion");
  });

  it("n'écrase pas un titre modifié entre-temps : retire seulement le paragraphe", async () => {
    const { view, input } = await setup();
    act(() => {
      fireEvent.change(input, { target: { value: "Point budget" } });
      fireEvent.blur(input);
    });
    await waitFor(() => expect(hoisted.storeTitle).toBe("Point budget"));
    hoisted.setStoreTitle.mockClear();

    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(view.state.doc.textContent).toBe("Première ligne");
    expect(input.value).toBe("Point budget");
    expect(hoisted.setStoreTitle).not.toHaveBeenCalled();
  });
});
