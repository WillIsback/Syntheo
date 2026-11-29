import { describe, expect, it, vi } from "vitest";

import { json2md, type JSONContent } from "../markdown";

// Issue 839 : les nœuds appLink et session existent dans le schéma de la note,
// pas dans le schéma Markdown ; json2md rendait toute la note vide.

const appLink = (attrs: Record<string, unknown>): JSONContent => ({
  type: "appLink",
  attrs,
});

const issueLink = appLink({
  provider: "github",
  kind: "issue",
  url: "https://github.com/lumen-labs/atelier/issues/12",
  owner: "lumen-labs",
  repo: "atelier",
  number: 12,
});

function doc(...content: JSONContent[]): JSONContent {
  return { type: "doc", content };
}

function paragraph(...content: JSONContent[]): JSONContent {
  return { type: "paragraph", content };
}

const text = (value: string): JSONContent => ({ type: "text", text: value });

describe("json2md with note-only nodes", () => {
  it("writes an appLink as a link labelled like its chip", () => {
    expect(json2md(doc(paragraph(text("Voir "), issueLink))).trim()).toBe(
      "Voir [lumen-labs/atelier Issue #12](https://github.com/lumen-labs/atelier/issues/12)",
    );
  });

  it("writes an appLink without http address as its label only", () => {
    const link = appLink({ ...issueLink.attrs, url: "smb://partage/x" });
    expect(json2md(doc(paragraph(text("Voir "), link))).trim()).toBe(
      "Voir lumen-labs/atelier Issue #12",
    );
  });

  it("falls back to the address when the chip has no label", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const link = appLink({
      provider: "inconnu",
      url: "https://exemple.invalid/a",
    });
    expect(json2md(doc(paragraph(text("Voir "), link))).trim()).toBe(
      "Voir [https://exemple.invalid/a](https://exemple.invalid/a)",
    );
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("writes a session node as its paragraph", () => {
    const session: JSONContent = {
      type: "session",
      attrs: { sessionId: "note-2", status: null, checked: null },
      content: [paragraph(text("Revue du jeudi"))],
    };
    expect(json2md(doc(paragraph(text("Lundi")), session)).trim()).toBe(
      "Lundi\n\nRevue du jeudi",
    );
  });

  it("writes nested nodes inside a list item", () => {
    const note = doc({
      type: "bulletList",
      content: [{ type: "listItem", content: [paragraph(issueLink)] }],
    });
    expect(json2md(note).trim()).toBe(
      "- [lumen-labs/atelier Issue #12](https://github.com/lumen-labs/atelier/issues/12)",
    );
  });

  it("leaves a note without these nodes unchanged", () => {
    const note = doc(paragraph(text("Lundi")), paragraph(text("Mardi")));
    expect(json2md(note)).toBe("Lundi\n\nMardi");
  });
});
