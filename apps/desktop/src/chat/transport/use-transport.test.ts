import { describe, expect, it, vi } from "vitest";

vi.mock("@syntheo/plugin-template", () => ({
  commands: { render: vi.fn() },
}));

import { appendMeetingContextToolGuidance } from "./use-transport";

// Consigne ajoutée au prompt système du chat : partie sur les images du
// dossier (issue 806).

describe("appendMeetingContextToolGuidance", () => {
  it("ajoute la consigne après le prompt système, ou la donne seule", () => {
    const guidance = appendMeetingContextToolGuidance("");
    expect(guidance).toMatch(/^Context and local meeting tool guidance:/);
    expect(appendMeetingContextToolGuidance("  Prompt  ")).toBe(
      `Prompt\n\n${guidance}`,
    );
    expect(appendMeetingContextToolGuidance(undefined)).toBeUndefined();
  });

  it("dit au modèle comment traiter une image du dossier", () => {
    const guidance = appendMeetingContextToolGuidance("") ?? "";
    expect(guidance).toContain(
      "For an image material, when the selected model reads images, the image is attached to the user's message for the current turn only; read it again in a later turn.",
    );
    expect(guidance).toContain(
      "Refer to an image by its filename and never write a link or a path to it.",
    );
  });
});
