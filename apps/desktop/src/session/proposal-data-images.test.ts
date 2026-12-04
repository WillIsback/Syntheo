import { describe, expect, it } from "vitest";

import { schema as noteSchema } from "@syntheo/editor/note";

import {
  PIXEL,
  UNREAD_DATA_IMAGE_FORMS,
} from "./fixtures/proposal-data-image-forms";
import {
  type ProposalImageContext,
  proposalDocument,
  proposalMarkdownToApply,
} from "./proposal-attachment-images";

// Image `data:` proposée (issue 800) : elle n'entre dans le document écrit
// que si la note porte déjà la même adresse, y compris sous une forme que le
// motif d'image du rapprochement ne lit pas et que md2json lit comme une
// image.

const context: ProposalImageContext = { body: null, knownIds: new Set() };

function images(doc: unknown): Array<Record<string, unknown>> {
  const found: Array<Record<string, unknown>> = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const { type, attrs, content } = node as {
      type?: string;
      attrs?: Record<string, unknown>;
      content?: unknown[];
    };
    if (type === "image") found.push(attrs ?? {});
    content?.forEach(visit);
  };
  visit(doc);
  return found;
}

function written(proposed: string, ctx = context) {
  return proposalDocument(proposalMarkdownToApply(proposed, ctx), ctx);
}

describe("proposalDocument, image data: absente de la note", () => {
  it.each(UNREAD_DATA_IMAGE_FORMS)(
    "writes no image for %s",
    (_label, image, alt) => {
      const doc = written(`Avant\n\n${image}`);
      expect(images(doc)).toEqual([]);
      expect(JSON.stringify(doc)).not.toContain("data:image");
      expect(JSON.stringify(doc)).toContain(alt);
      expect(() => noteSchema.nodeFromJSON(doc).check()).not.toThrow();
    },
  );

  it("keeps the alt text in its sentence", () => {
    const doc = written(`Voir ![Graphique [a [b]]](${PIXEL}) ici`);
    expect(doc.content).toHaveLength(1);
    expect(doc.content?.[0].type).toBe("paragraph");
    expect(doc.content?.[0].content?.map((node) => node.text).join("")).toBe(
      "Voir Graphique [a [b]] ici",
    );
  });

  it("still writes a data image that the note holds, in any form", () => {
    const withPixel = {
      body: JSON.stringify({
        type: "doc",
        content: [{ type: "image", attrs: { src: PIXEL, alt: "Graphique" } }],
      }),
      knownIds: new Set<string>(),
    };
    for (const proposed of [
      `![Graphique](${PIXEL})`,
      `![Graphique [a [b]]](${PIXEL})`,
      `![Graphique](${PIXEL} (titre))`,
    ]) {
      expect(images(written(proposed, withPixel))).toEqual([
        expect.objectContaining({ src: PIXEL }),
      ]);
    }
  });
});
