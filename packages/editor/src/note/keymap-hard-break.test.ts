import type { Node as PMNode } from "prosemirror-model";
import {
  EditorState,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { describe, expect, it } from "vitest";

import { buildKeymap } from "./keymap";
import { schema } from "./schema";

// Issue 936 : Maj+Entrée insère un saut de ligne (`hardBreak`) dans une
// note, comme dans le chat et les éditeurs courants. Dans un bloc de code,
// c'est un retour à la ligne du code.

function shiftEnter(source: PMNode, pos: number) {
  const keys = buildKeymap();
  let state = EditorState.create({
    schema,
    doc: source,
    selection: TextSelection.create(source, pos),
    plugins: [keys],
  });
  const view = {
    composing: false,
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
    endOfTextblock: () => false,
  } as Pick<
    EditorView,
    "composing" | "dispatch" | "endOfTextblock" | "state"
  > as EditorView;
  const handled = keys.props.handleKeyDown?.(
    view,
    new KeyboardEvent("keydown", { key: "Enter", shiftKey: true }),
  );
  return { handled, json: state.doc.toJSON() };
}

describe("Maj+Entrée dans une note", () => {
  it("coupe la ligne d'un paragraphe par un saut de ligne", () => {
    const source = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("Ligne ALigne B")]),
    ]);

    const { handled, json } = shiftEnter(source, 1 + "Ligne A".length);

    expect(handled).toBe(true);
    expect(json).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ligne A" },
            { type: "hardBreak" },
            { type: "text", text: "Ligne B" },
          ],
        },
      ],
    });
  });

  it("reste dans l'élément de liste", () => {
    const source = schema.node("doc", null, [
      schema.node("bulletList", null, [
        schema.node("listItem", null, [
          schema.node("paragraph", null, [schema.text("AB")]),
        ]),
      ]),
    ]);

    const { json } = shiftEnter(source, 3 + 1);

    expect(json.content[0].content).toHaveLength(1);
    expect(json.content[0].content[0].content[0].content).toEqual([
      { type: "text", text: "A" },
      { type: "hardBreak" },
      { type: "text", text: "B" },
    ]);
  });

  it("ajoute un retour à la ligne dans un bloc de code", () => {
    const source = schema.node("doc", null, [
      schema.node("codeBlock", null, [schema.text("ab")]),
    ]);

    const { json } = shiftEnter(source, 2);

    expect(json.content[0].content).toEqual([{ type: "text", text: "a\nb" }]);
  });
});
