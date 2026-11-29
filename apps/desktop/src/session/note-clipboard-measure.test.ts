import { describe, expect, it } from "vitest";

import measureCase from "./clipboard-measure-case.json";
import { noteClipboardHtml } from "./note-clipboard-html";

import { pastedHtmlForMeasure } from "~/mesure/pasted-html";
import { getStoredNoteMarkdown } from "~/session/components/note-input/header-shared";

// Mesure de la bêta et « Copier » riche (issue 807). Le crate `mesure` lit le
// même cas (`crates/mesure/src/clipboard_tests.rs`) : la version générée et ce
// collage donnent une reprise nulle, l'image comptant pour son seul texte
// alternatif.
const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("rich Copy and the beta measurement", () => {
  it("keeps the generated text the measurement compares", () => {
    expect(getStoredNoteMarkdown(measureCase.body)).toBe(measureCase.markdown);
  });

  it("copies a summary with an image as the shared case", () => {
    const html = noteClipboardHtml(
      JSON.parse(measureCase.body),
      new Map([["architecture.png", PNG]]),
    );
    expect(html).toBe(measureCase.html);
  });

  it("sends the paste to the measurement without the image data", () => {
    const pasted = pastedHtmlForMeasure(measureCase.html);
    expect(pasted).toBe(measureCase.pasted);
    expect(pasted).not.toContain("data:");
    expect(pasted).toContain('alt="Schéma de l&#39;architecture cible"');
    // Rien d'autre ne change dans le HTML.
    expect(pasted).toBe(measureCase.html.replace(` src="${PNG}"`, ""));
    expect(
      pastedHtmlForMeasure("<img alt='a' src='data:image/gif;base64,R0'>"),
    ).toBe("<img alt='a'>");
    expect(pastedHtmlForMeasure('<img src="https://example.org/x.png">')).toBe(
      '<img src="https://example.org/x.png">',
    );
  });

  // Le retrait reste dans les balises `<img>` : un texte de corps qui cite
  // l'attribut garde ses mots, sinon la mesure compterait des suppressions.
  it("only strips data: addresses inside img tags", () => {
    const body =
      '<p>on ecrit img src="data:image/png;base64,AQID" puis on valide</p>';
    expect(pastedHtmlForMeasure(body)).toBe(body);
    expect(
      pastedHtmlForMeasure(
        `<p>avant</p><IMG alt="a > b" SRC = "data:x"><p>src='data:y'</p>`,
      ),
    ).toBe(`<p>avant</p><IMG alt="a > b"><p>src='data:y'</p>`);
  });
});
