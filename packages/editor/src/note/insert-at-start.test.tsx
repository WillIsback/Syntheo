import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { NoteEditor, type NoteEditorRef } from "./index";

// Issue 995 : la suite du titre coupée par Entrée est envoyée en tête de la
// note par `insertAtStartAndFocus` ; le texte doit y arriver vraiment.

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

describe("insertAtStartAndFocus", () => {
  it("met le texte transféré en tête de la note", async () => {
    const ref = createRef<NoteEditorRef>();
    let ready = false;
    render(
      <NoteEditor
        ref={ref}
        initialContent={{
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Notes" }] },
          ],
        }}
        onViewReady={() => {
          ready = true;
        }}
      />,
    );
    await vi.waitFor(() => expect(ready).toBe(true));

    act(() => {
      ref.current!.commands.insertAtStartAndFocus(" budget");
    });

    expect(ref.current!.view!.state.doc.textContent).toBe(" budgetNotes");
  });
});
