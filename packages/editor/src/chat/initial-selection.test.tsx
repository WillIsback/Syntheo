import { act, render } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { ChatEditor, type ChatEditorHandle, type JSONContent } from "./index";

// Issue 953 : « Demander au dossier » ouvre le chat avec la mention du
// dossier déjà dans le champ ; le curseur restait avant elle, et le texte
// tapé partait devant la mention.

const seeded: JSONContent = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        {
          type: "mention-@",
          attrs: { id: "/vault/Clients", type: "folder", label: "Clients" },
        },
        { type: "text", text: " " },
      ],
    },
  ],
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("ChatEditor : sélection initiale", () => {
  it("place le curseur après un brouillon pré-rempli", () => {
    const ref = createRef<ChatEditorHandle>();
    render(<ChatEditor ref={ref} initialContent={seeded} />);

    act(() => {
      ref.current!.focus();
      ref.current!.insertText("Quels risques ?");
    });

    const paragraph = ref.current!.getJSON()!.content![0]!;
    expect(paragraph.content!.map((node) => node.type)).toEqual([
      "mention-@",
      "text",
    ]);
    expect(paragraph.content![1]!.text).toBe(" Quels risques ?");
  });
});
