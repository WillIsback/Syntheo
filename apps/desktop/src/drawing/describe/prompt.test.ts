import { describe, expect, it } from "vitest";

import {
  buildSketchCleanupPrompt,
  SKETCH_CLEANUP_INSTRUCTIONS,
  transcriptExcerpt,
} from "./prompt";

describe("entrée de la passe « mise au propre »", () => {
  it("met note et transcription avant le squelette (préfixe en cache)", () => {
    expect(
      buildSketchCleanupPrompt({
        skeleton: '{"nodes":[]}',
        note: "  Pilote en mars. ",
        transcript: "",
      }),
    ).toBe(
      [
        "Meeting notes:",
        "Pilote en mars.",
        "",
        "Transcript excerpt:",
        "(none)",
        "",
        "Sketch skeleton:",
        '{"nodes":[]}',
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

  // Décision de William (§ 12.8) : terminer un dessin inachevé, 5 ajouts
  // au plus, jamais un nouveau départ ni une étape intercalée.
  it("permet de terminer le dessin, sans nouveau départ", () => {
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/at most 5/);
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/never a new starting point/i);
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/never a step between/i);
  });

  it("demande toujours le type, sans en suggérer un", () => {
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/"type", always given/);
    expect(SKETCH_CLEANUP_INSTRUCTIONS).not.toMatch(/suggest/i);
  });

  it("ne dépend pas du croquis (consigne identique d'une requête à l'autre)", () => {
    expect(SKETCH_CLEANUP_INSTRUCTIONS).not.toMatch(/\$\{|undefined/);
  });
});
