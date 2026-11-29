import { describe, expect, it } from "vitest";

import { withoutDataImages } from "./chat-note-markdown";

// Le retrait des images `data:` tourne sur le fil principal à chaque message
// du chat et à chaque recherche dans les notes (issue 800) : il doit rester
// linéaire sur une note hostile. Comparaison de durée entre deux tailles
// (×8), pas de seuil absolu : un balayage linéaire en est vers ×8 et reste
// sous ×32 même sur un runner bruité, un motif quadratique en est vers ×64. La petite taille double jusqu'à ce que sa
// mesure dépasse 2 ms : les deux mesures restent loin du bruit d'une mesure
// très courte, même sur un runner chargé ou très rapide.

const START = 2_000;
const MAX_SMALL = 1_000_000;
const MIN_SMALL_MS = 2;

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
  let size = START;
  let small = bestTime(build(size));
  while (small < MIN_SMALL_MS && size < MAX_SMALL) {
    size *= 2;
    small = bestTime(build(size));
  }
  const large = bestTime(build(size * 8));
  return large / Math.max(small, MIN_SMALL_MS);
}

describe("withoutDataImages on a hostile note (issue 800)", () => {
  it("stays linear on a run of image openings without a closing bracket", () => {
    expect(growth((size) => "![".repeat(size / 2))).toBeLessThan(32);
  });

  it("stays linear on a data image opening followed by blanks", () => {
    expect(growth((size) => `![a](data:${" ".repeat(size)}`)).toBeLessThan(32);
  });

  // L'ancien motif débordait la pile de retour arrière d'irregexp (64 Mo,
  // fixe, indépendante de --stack-size) dès 8 400 000 caractères : 10 000 000
  // suffit à la preuve.
  it("does not overflow the stack on a long unclosed bracketed data address", () => {
    const markdown = `![a](<data:${"x".repeat(10_000_000)}\n)`;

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
    ).toBeLessThan(32);
  });

  // Toutes les ouvertures d'une ligne trouvent le même « > » : la suite qui
  // le suit (blancs, titre puis blancs, sauts de ligne) n'est lue qu'une fois.
  it.each([
    ["blanks", (size: number) => `>${" ".repeat(size)}`],
    ["a title then blanks", (size: number) => `> "t"${" ".repeat(size)}`],
    ["line breaks", (size: number) => `>${"\n".repeat(size)}`],
  ])(
    "stays linear on bracketed data openings sharing one closing angle before %s",
    (_name, after) => {
      expect(
        growth((size) => "![a](<data:x".repeat(size / 12) + after(size)),
      ).toBeLessThan(32);
    },
  );

  // Une ouverture nue (base64 ou à titre) entre deux ouvertures entre
  // chevrons lit sa propre fin : la fin de la suite après le « > » partagé
  // ne doit pas être relue à l'ouverture entre chevrons suivante.
  it.each([
    ["base64", "![a](data:;base64,x "],
    ["titled", '![a](data:x "'],
  ])(
    "stays linear on bracketed data openings interleaved with %s bare openings",
    (_name, bare) => {
      const pair = `![a](<data:x${bare}`;
      expect(
        growth(
          (size) => pair.repeat(size / pair.length) + `>${" ".repeat(size)}`,
        ),
      ).toBeLessThan(32);
    },
  );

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
