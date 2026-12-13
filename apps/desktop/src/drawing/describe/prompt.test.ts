import { describe, expect, it } from "vitest";

import {
  buildSketchCleanupPrompt,
  contextBudget,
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

  // Spec § 12.3 (issue 971) : la langue de la réunion est dite ; la
  // consigne de l'utilisateur vient en dernier ; plus de coupe fixe.
  it("dit la langue de la réunion, en tête (préfixe en cache)", () => {
    const prompt = buildSketchCleanupPrompt({
      skeleton: "{}",
      note: "",
      transcript: "",
      language: "fr",
    });
    expect(prompt.split("\n")[0]).toBe(
      "Meeting language: French (fr). Write all new text in French.",
    );
  });

  it("met la consigne de l'utilisateur en dernier", () => {
    const prompt = buildSketchCleanupPrompt({
      skeleton: "{}",
      note: "",
      transcript: "",
      instruction: "  Ajoute l'étape de livraison. ",
    });
    expect(prompt.endsWith("User request:\nAjoute l'étape de livraison.")).toBe(
      true,
    );
  });

  it("garde une longue réunion entière avec une grande fenêtre de contexte", () => {
    const transcript = "mot ".repeat(20_000).trim();
    const prompt = buildSketchCleanupPrompt({
      skeleton: "{}",
      note: "",
      transcript,
      contextTokens: 131_072,
    });
    expect(prompt).toContain(transcript);
  });

  it("répartit la fenêtre de contexte : la moitié pour la transcription", () => {
    expect(contextBudget(32_000).transcriptChars).toBe(48_000);
    expect(contextBudget().transcriptChars).toBe(48_000);
    expect(contextBudget(8_000).transcriptChars).toBeGreaterThanOrEqual(6_000);
  });

  it("autorise, sur demande de l'utilisateur, des ajouts ailleurs qu'en fin", () => {
    expect(SKETCH_CLEANUP_INSTRUCTIONS).toMatch(/User request/);
  });
});
