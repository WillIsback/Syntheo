// Aides partagées des tests de correction d'une synthèse avec images
// (issue 800) : session-correction-images.test.ts et
// session-correction-images-guard.test.ts.

import { expect } from "vitest";

import { json2md, type JSONContent } from "@syntheo/editor/markdown";
import { schema as noteSchema } from "@syntheo/editor/note";

import { planSummaryCorrections } from "./session-correction-plan";

export const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";

export function note(content: JSONContent[]) {
  const doc = { type: "doc", content };
  return {
    id: "note-1",
    title: "Synthèse",
    markdown: json2md(doc),
    content: JSON.stringify(doc),
    contentFormat: "prosemirror_json",
    templateId: "",
    position: 0,
  };
}

// Synthèse au format Markdown hérité : le corps est le Markdown lui-même.
export function legacyNote(markdown: string) {
  return {
    id: "note-1",
    title: "Synthèse",
    markdown,
    content: markdown,
    contentFormat: "markdown",
    templateId: "",
    position: 0,
  };
}

export function paragraph(text: string) {
  return { type: "paragraph", content: [{ type: "text", text }] };
}

export function image(attrs: Record<string, unknown>) {
  return { type: "image", attrs };
}

export function plan(
  source: ReturnType<typeof note>,
  oldText: string,
  newText = "",
) {
  return planSummaryCorrections({ notes: [source], oldText, newText });
}

// Plan d'une correction refusée : rien n'est écrit, la synthèse est signalée.
export const REFUSED = {
  changes: [],
  updates: [],
  refusedNoteIds: ["note-1"],
};

// Refus dû à la note elle-même (commentaire HTML ouvert avant une image,
// caractère des repères) : aucune correction ne peut passer.
export const REFUSED_BY_NOTE = {
  ...REFUSED,
  unsupportedNoteIds: ["note-1"],
};

export function nextDoc(result: ReturnType<typeof plan>) {
  const content = result.updates[0]?.nextContent;
  expect(content).toBeDefined();
  return JSON.parse(content ?? "{}") as Record<string, unknown>;
}

export function images(doc: unknown): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as {
      type?: string;
      attrs?: Record<string, unknown>;
      content?: unknown[];
    };
    if (node.type === "image") found.push(node.attrs ?? {});
    node.content?.forEach(visit);
  };
  visit(doc);
  return found;
}

export function expectValid(doc: unknown) {
  expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
}
