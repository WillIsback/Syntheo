import { describe, expect, it } from "vitest";

import { withoutDataImages } from "./chat-note-markdown";

// Le retrait des images `data:` tourne sur le fil principal à chaque message
// du chat et à chaque recherche dans les notes (issue 800) : il doit rester
// linéaire sur une note hostile. Comparaison de durée entre deux tailles
// (×8), pas de seuil absolu : un balayage linéaire reste sous ×16, un motif
// quadratique en est vers ×64. La petite mesure a un plancher d'une
// milliseconde pour que le bruit d'une mesure très courte ne compte pas.

const SMALL = 5_000;
const LARGE = SMALL * 8;

function bestTime(markdown: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run += 1) {
    const start = performance.now();
    withoutDataImages(markdown);
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

function growth(build: (size: number) => string): number {
  const small = bestTime(build(SMALL));
  const large = bestTime(build(LARGE));
  return large / Math.max(small, 1);
}

describe("withoutDataImages on a hostile note (issue 800)", () => {
  it("stays linear on a run of image openings without a closing bracket", () => {
    expect(growth((size) => "![".repeat(size / 2))).toBeLessThan(16);
  });

  it("stays linear on a data image opening followed by blanks", () => {
    expect(growth((size) => `![a](data:${" ".repeat(size)}`)).toBeLessThan(16);
  });

  it("does not overflow the stack on a long unclosed bracketed data address", () => {
    const markdown = `![a](<data:${"x".repeat(16_000_000)}\n)`;

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("strips a long bracketed data address", () => {
    const markdown = `Avant ![a](<data:${"x".repeat(1_000_000)}>) après`;

    expect(withoutDataImages(markdown)).toBe("Avant a après");
  });

  it("leaves an unclosed data image and the following paragraphs as they are", () => {
    const markdown =
      "Avant ![Schéma](data:image/png;base64,AAAA\n\nParagraphe suivant) et fin";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("leaves an unclosed data image followed by a parenthesis as it is", () => {
    const markdown = "![Schéma](data:image/png;base64,AAAA suite (note) fin";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("stays linear on base64 images sharing one run of blanks", () => {
    expect(
      growth(
        (size) => "![a](data:;base64,A".repeat(size / 20) + " ".repeat(size),
      ),
    ).toBeLessThan(16);
  });

  it("strips a closed SVG data address that contains a blank line", () => {
    const markdown = "![s](data:image/svg+xml;utf8,<svg>\n\n<rect/></svg>) fin";

    expect(withoutDataImages(markdown)).toBe("s fin");
  });

  it("stops an unclosed base64 data address at the end of its line", () => {
    const markdown = "![a](data:image/png;base64,AAAA\nvoir point 3) suite";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("strips a base64 data address followed by a title", () => {
    expect(
      withoutDataImages("![a](data:image/png;base64,AAAA\n'Titre') fin"),
    ).toBe("a fin");
  });

  it("leaves an unclosed base64 data image with CRLF endings as it is", () => {
    const markdown = "![a](data:image/png;base64,AAAA\r\n\r\nParagraphe) fin";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("does not take an image across a CRLF blank line in its alt text", () => {
    const markdown = "![Début\r\n\r\nautre](data:image/png;base64,AAAA)";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });

  it("does not take an image across a blank line in its alt text", () => {
    const markdown = "![Début\n\nautre paragraphe](data:image/png;base64,AAAA)";

    expect(withoutDataImages(markdown)).toBe(markdown);
  });
});
