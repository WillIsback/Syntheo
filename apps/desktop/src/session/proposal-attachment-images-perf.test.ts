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

// Barres obliques inverses devant « ![ » (issue 800). Mesure du lead sous
// JavaScriptCore (binaire jsc de WebKitGTK 2.54 et WebView WebKitGTK 2.52.6
// de l'image de build de l'AppImage) : l'ancien lookbehind
// `(?<=(?:^|[^\\])(?:\\\\)*)` des motifs d'image était quadratique sur une
// suite de barres (1 000 barres puis une image : 11-12 ms ; 2 000 : 46-48 ms),
// puis, à partir d'environ 5 000 barres, JavaScriptCore abandonnait et
// rendait « aucune correspondance » (≈ 92-99 ms), là où V8 trouve l'image en
// moins d'une milliseconde. Ces cas passent sous V8 dans les deux versions :
// ils gardent la parité (résultat) et la durée sur le moteur des tests.
describe("withProposalAttachmentImages après des barres obliques inverses", () => {
  const rewritten = '![a](attachment://a.png "char-editor-width=40")';

  it("handles 100 000 backslashes", () => {
    const markdown = "\\".repeat(100000);
    const { result, ms } = timed(markdown);
    expect(result).toBe(markdown);
    expect(ms).toBeLessThan(1000);
  });

  it("handles blocks of 200 backslashes followed by an image opening", () => {
    const block = `${"\\".repeat(200)}![`;
    const markdown = block.repeat(Math.ceil(200000 / block.length));
    const { result, ms } = timed(markdown);
    expect(result).toBe(markdown);
    expect(ms).toBeLessThan(1000);
  });

  it.each([2000, 5000, 100000])(
    "reads an image after %i backslashes (even count)",
    (count) => {
      const prefix = "\\".repeat(count);
      const { result, ms } = timed(`${prefix}![a](attachment://x)`);
      expect(result).toBe(`${prefix}${rewritten}`);
      expect(ms).toBeLessThan(1000);
    },
  );

  it.each([2001, 5001, 100001])(
    "keeps an escaped image after %i backslashes as text (odd count)",
    (count) => {
      const markdown = `${"\\".repeat(count)}![a](attachment://x)`;
      const { result, ms } = timed(markdown);
      expect(result).toBe(markdown);
      expect(ms).toBeLessThan(1000);
    },
  );

  it("reads every unescaped image among escaped ones", () => {
    const markdown = "\\![a](x) \\\\![a](x) \\\\\\![a](x) ![a](x)";
    const { result } = timed(markdown);
    // Seule la deuxième image (deux barres) prend la pièce jointe de la note :
    // la quatrième n'a plus de candidate et garde son adresse.
    expect(result).toBe(`\\![a](x) \\\\${rewritten} \\\\\\![a](x) ![a](x)`);
  });

  it("handles repeated image openings after backslashes when reducing", () => {
    for (const markdown of [
      "\\![".repeat(50000),
      "\\\\![a](".repeat(30000),
      "\\![[".repeat(50000),
      "![".repeat(50000),
      "![a](".repeat(30000),
      "![[".repeat(50000),
      `${"\\".repeat(100000)}![a][b]\n\n[b]: x`,
      `${"\\".repeat(5000)}![a](attachment://a.png) \`x\``,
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
