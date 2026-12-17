import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { NoteEditor } from "../note";
import { SlashCommandContext } from "./slash-command-context";

// Issue 993 : dans une note, « /dessin » puis Entrée insérait le dessin en
// tête de note, laissait le texte « /dessin » et le menu ouvert. Une
// commande de l'application (ExtraSlashCommand) est lancée à la place de
// la commande : le texte « /… » est déjà retiré, le curseur est là où il
// était, et le menu se ferme.

// jsdom ne mesure rien : ProseMirror et le menu flottant demandent des
// rectangles, vides ici.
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

function Icon() {
  return null;
}

async function mount(run: (view: EditorView) => void) {
  let view: EditorView | null = null;
  const result = render(
    <SlashCommandContext.Provider
      value={{
        extra: [
          {
            id: "drawing",
            label: "Drawing",
            keywords: ["dessin"],
            icon: Icon,
            run,
          },
        ],
      }}
    >
      <NoteEditor
        initialContent={{
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: "Premier" }] },
            { type: "paragraph", content: [{ type: "text", text: "Second" }] },
          ],
        }}
        onViewReady={(ready) => {
          view = ready;
        }}
      />
    </SlashCommandContext.Provider>,
  );
  await vi.waitFor(() => expect(view).not.toBeNull());
  return { view: view as unknown as EditorView, ...result };
}

function typeAtEnd(view: EditorView, text: string) {
  act(() => {
    const end = view.state.doc.content.size - 1;
    const tr = view.state.tr.insertText(text, end, end);
    view.dispatch(
      tr.setSelection(TextSelection.create(tr.doc, end + text.length)),
    );
  });
}

describe("commande « / » de l'application", () => {
  it("est lancée à la place de la commande, texte retiré", async () => {
    const seen: { text: string; cursor: number; docSize: number }[] = [];
    const { view } = await mount((runView) => {
      seen.push({
        text: runView.state.doc.textContent,
        cursor: runView.state.selection.from,
        docSize: runView.state.doc.content.size,
      });
    });
    typeAtEnd(view, " /dessin");
    expect(document.body.textContent).toContain("Drawing");

    act(() => {
      fireEvent.keyDown(view.dom, { key: "Enter" });
    });

    expect(seen).toHaveLength(1);
    expect(seen[0]!.text).toBe("PremierSecond ");
    expect(seen[0]!.cursor).toBe(seen[0]!.docSize - 1);
    expect(view.state.doc.textContent).toBe("PremierSecond ");
    expect(document.body.textContent).not.toContain("Drawing");
  });
});

// Issue 993 (suite) : menu « / » ouvert, puis le focus passe hors de
// l'éditeur (cadre de dessin ouvert par Ctrl Maj D) : le menu restait
// affiché, et Échap ne le fermait plus. Il se ferme quand l'éditeur perd
// le focus vers un autre élément, et au premier Échap, où que soit le
// focus.
describe("menu « / » quand le focus quitte l'éditeur", () => {
  const menuOpen = () => document.body.textContent?.includes("Drawing");

  it("se ferme quand l'éditeur perd le focus vers un autre élément", async () => {
    const { view } = await mount(() => {});
    typeAtEnd(view, " /des");
    expect(menuOpen()).toBe(true);

    const outside = document.createElement("button");
    document.body.append(outside);
    act(() => {
      fireEvent.blur(view.dom, { relatedTarget: outside });
    });

    expect(menuOpen()).toBe(false);
    outside.remove();
  });

  it("reste ouvert quand le focus passe dans le menu lui-même", async () => {
    const { view } = await mount(() => {});
    typeAtEnd(view, " /des");
    const menu = document.querySelector("[data-editor-escape-consumer]")!;
    const item = menu.querySelector("button")!;

    act(() => {
      fireEvent.blur(view.dom, { relatedTarget: item });
    });

    expect(menuOpen()).toBe(true);
  });

  it("se ferme au premier Échap, même hors de l'éditeur", async () => {
    const { view } = await mount(() => {});
    typeAtEnd(view, " /des");
    expect(menuOpen()).toBe(true);

    act(() => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });

    expect(menuOpen()).toBe(false);
  });
});
