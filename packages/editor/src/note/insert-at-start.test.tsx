import { act, cleanup, render } from "@testing-library/react";
import { closeHistory, redo, undo } from "prosemirror-history";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { NoteEditor, type NoteEditorRef } from "./index";

// Issue 995 : la suite du titre coupée par Entrée est envoyée en tête de la
// note par `insertAtStartAndFocus`. Comme dans un traitement de texte, elle
// devient un paragraphe à part, curseur à son début, en un pas d'historique.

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

afterEach(() => {
  cleanup();
});

async function mount() {
  const content = [
    { type: "paragraph", content: [{ type: "text", text: "Première ligne" }] },
  ];
  const ref = createRef<NoteEditorRef>();
  let ready = false;
  render(
    <NoteEditor
      ref={ref}
      initialContent={{ type: "doc", content } as never}
      onViewReady={() => {
        ready = true;
      }}
    />,
  );
  await vi.waitFor(() => expect(ready).toBe(true));
  return { view: ref.current!.view!, commands: ref.current!.commands };
}

const paragraphs = (view: NonNullable<NoteEditorRef["view"]>) => {
  const texts: string[] = [];
  view.state.doc.forEach((node) => texts.push(node.textContent));
  return texts;
};

describe("insertAtStartAndFocus", () => {
  it("met la suite coupée, sans ses blancs, dans un paragraphe à part en tête", async () => {
    const { view, commands } = await mount();

    act(() => {
      commands.insertAtStartAndFocus("  budget ");
    });

    expect(paragraphs(view)).toEqual(["budget", "Première ligne"]);
    const { selection } = view.state;
    expect(selection.empty).toBe(true);
    expect(selection.$from.parentOffset).toBe(0);
    expect(selection.$from.parent.textContent).toBe("budget");
  });

  it("n'ajoute rien pour une suite vide ou faite de blancs", async () => {
    const { view, commands } = await mount();
    const before = view.state.doc;

    act(() => {
      commands.insertAtStartAndFocus("   ");
    });

    expect(view.state.doc.eq(before)).toBe(true);
  });

  it("s'annule en un seul pas d'historique", async () => {
    const { view, commands } = await mount();
    const before = view.state.doc;

    act(() => {
      commands.insertAtStartAndFocus("budget");
    });
    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(view.state.doc.eq(before)).toBe(true);
  });
});

// Issue 995 (QA 0.10.0-14) : Ctrl+Z dans la note juste après la coupure
// retirait le paragraphe, mais le titre restait coupé : la suite était
// perdue. L'appelant est prévenu quand ce pas est annulé, puis refait.
describe("annulation de la suite envoyée en tête", () => {
  it("prévient l'appelant à l'annulation, puis à la reprise", async () => {
    const { view, commands } = await mount();
    const onUndo = vi.fn();
    const onRedo = vi.fn();

    act(() => {
      commands.insertAtStartAndFocus("budget", { onUndo, onRedo });
    });
    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(paragraphs(view)).toEqual(["Première ligne"]);
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onRedo).not.toHaveBeenCalled();

    act(() => {
      redo(view.state, view.dispatch);
    });

    expect(paragraphs(view)).toEqual(["budget", "Première ligne"]);
    expect(onRedo).toHaveBeenCalledTimes(1);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("ne prévient qu'à l'annulation de la coupure, pas d'une frappe faite après", async () => {
    const { view, commands } = await mount();
    const onUndo = vi.fn();

    act(() => {
      commands.insertAtStartAndFocus("budget", { onUndo, onRedo: vi.fn() });
    });
    act(() => {
      const end = view.state.doc.content.size - 1;
      view.dispatch(closeHistory(view.state.tr.insertText(" final", end)));
    });
    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(paragraphs(view)).toEqual(["budget", "Première ligne"]);
    expect(onUndo).not.toHaveBeenCalled();

    act(() => {
      undo(view.state, view.dispatch);
    });

    expect(paragraphs(view)).toEqual(["Première ligne"]);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});
