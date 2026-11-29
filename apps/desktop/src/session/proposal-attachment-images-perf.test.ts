import { describe, expect, it } from "vitest";

import { withProposalAttachmentImages } from "./proposal-attachment-images";

// Markdown d'agent sans limite de taille (issue 800) : le rapprochement tourne
// à l'application et dans la relecture, à chaque rendu. Chaque motif doit
// rester linéaire sur une entrée hostile.

const note = JSON.stringify({
  type: "doc",
  content: [
    {
      type: "image",
      attrs: { attachmentId: "a.png", alt: "a", editorWidth: 40 },
    },
  ],
});

function timed(markdown: string): { result: string; ms: number } {
  const start = performance.now();
  const result = withProposalAttachmentImages(markdown, note, {
    knownIds: new Set(["a.png"]),
    restoreWidths: true,
  });
  return { result, ms: performance.now() - start };
}

describe("withProposalAttachmentImages sur une entrée hostile", () => {
  it("handles a long run of image openings", () => {
    const markdown = "![".repeat(50000);
    const { result, ms } = timed(markdown);
    expect(result).toBe(markdown);
    expect(ms).toBeLessThan(1000);
  });

  it("handles an image opening followed by many spaces", () => {
    const markdown = `![a](${" ".repeat(100000)}`;
    const { result, ms } = timed(markdown);
    expect(result).toBe(markdown);
    expect(ms).toBeLessThan(1000);
  });

  it("handles an image opening followed by many spaces then a closing", () => {
    const markdown = `![a](${" ".repeat(100000)})`;
    const { ms } = timed(markdown);
    expect(ms).toBeLessThan(1000);
  });

  it("handles long runs of backticks", () => {
    for (const markdown of [
      "`".repeat(50000),
      "`a".repeat(200000),
      "`` `".repeat(150000),
      "x``y`".repeat(150000),
      "a\\`".repeat(200000),
      "`a\nb".repeat(150000),
      "``a\n`".repeat(150000),
    ]) {
      const { result, ms } = timed(markdown);
      expect(result).toBe(markdown);
      expect(ms).toBeLessThan(1000);
    }
  });

  it("still finds the image after a long hostile prefix", () => {
    const { result, ms } = timed(`${"`a".repeat(200000)}\n\n![a]()`);
    expect(
      result.endsWith('![a](attachment://a.png "char-editor-width=40")'),
    ).toBe(true);
    expect(ms).toBeLessThan(1000);
  });

  it("handles a long alt text without closing bracket", () => {
    const markdown = `![${"a".repeat(100000)}`;
    const { result, ms } = timed(markdown.repeat(3));
    expect(result).toBe(markdown.repeat(3));
    expect(ms).toBeLessThan(1000);
  });

  it("handles hostile raw HTML images and references when reducing", () => {
    for (const markdown of [
      "<img ".repeat(50000),
      `<img alt="${"a".repeat(100000)}`,
      "![a][".repeat(50000),
      "![a]".repeat(50000) + "\n\n[a]: x",
      "[a]:".repeat(50000),
      `${">".repeat(100000)}[a]`,
    ]) {
      const start = performance.now();
      withProposalAttachmentImages(markdown, note, {
        knownIds: new Set(["a.png"]),
        reduceUnmatched: true,
      });
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });

  // Motifs sans borne de longueur (issue 800) : une vraie image data: et une
  // balise <img> longue doivent être lues, sans coût quadratique.
  it("handles unbounded images, titles and HTML regions when reducing", () => {
    const data = `data:image/png;base64,${"A".repeat(200000)}`;
    for (const markdown of [
      `![a](${data}`,
      `![a](${data} "${"t".repeat(100000)}`,
      `![a](<${data}`,
      `![a](${data})`.repeat(20),
      `![${"[a]".repeat(50000)}`,
      `![${"a".repeat(100000)}](x`,
      '![a](x "'.repeat(30000),
      "](".repeat(100000),
      `<img src="${data}"`,
      "<!--".repeat(50000),
      "<!-- ![a](x)".repeat(20000),
      "<div>\n![a](x)\n".repeat(20000),
      "<x>\n\n".repeat(50000),
      "`<!--` ![a](x) ".repeat(20000),
    ]) {
      const start = performance.now();
      withProposalAttachmentImages(markdown, note, {
        knownIds: new Set(["a.png"]),
        restoreWidths: true,
        reduceUnmatched: true,
      });
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});
