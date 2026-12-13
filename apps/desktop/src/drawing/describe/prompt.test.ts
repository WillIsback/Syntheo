import { describe, expect, it } from "vitest";

import {
  buildSketchCleanupPrompt,
  SKETCH_CLEANUP_INSTRUCTIONS,
  transcriptExcerpt,
} from "./prompt";

describe("entrée de la passe « mise au propre »", () => {
  it("assemble croquis, note et transcription", () => {
    expect(
      buildSketchCleanupPrompt({
        sketchLines: ["rectangle r1 « Postes »"],
        note: "  Pilote en mars. ",
        transcript: "",
      }),
    ).toBe(
      [
        "Sketch, drawn elements:",
        "- rectangle r1 « Postes »",
        "",
        "Meeting notes:",
        "Pilote en mars.",
        "",
        "Transcript excerpt:",
        "(none)",
      ].join("\n"),
    );
  });

  it("garde la transcription courte entière", () => {
    expect(transcriptExcerpt(" bonjour à tous ")).toBe("bonjour à tous");
  });

  it("prend la fin d'une longue transcription, coupée à un mot", () => {
    const words = Array.from({ length: 2000 }, (_, i) => `mot${i}`).join(" ");
    const excerpt = transcriptExcerpt(words, undefined, 100);
    expect(excerpt.length).toBeLessThanOrEqual(100);
    expect(excerpt.endsWith("mot1999")).toBe(true);
    expect(excerpt.startsWith("mot")).toBe(true);
  });

  it("centre l'extrait sur le moment du dessin", () => {
    const words = Array.from({ length: 2000 }, (_, i) => `mot${i}`).join(" ");
    const anchor = words.indexOf("mot1000 ");
    const excerpt = transcriptExcerpt(words, anchor, 120);
    expect(excerpt).toContain("mot999");
    expect(excerpt).not.toContain("mot1999");
  });

  // Retour de William : compléter le dessin seul, sans nouvelle boîte.
  it("demande de compléter le dessin sans y ajouter de nœud", () => {
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/never add a node/i);
    expect(SKETCH_CLEANUP_INSTRUCTIONS).not.toMatch(/insert a step/i);
    expect(SKETCH_CLEANUP_INSTRUCTIONS).not.toMatch(/a missing step/i);
  });
});
