import { describe, expect, it } from "vitest";

import { type JSONContent, md2json } from "@syntheo/editor/markdown";

import {
  isolateImageMarkers,
  replaceImageMarkers,
} from "./summary-image-markers";

import { extractNoteMarks } from "~/session/note-marks";

// QA 0.10.0-26 (G1073, D-26b) : un modèle sans vision imite la note, qui
// montre « [Image] (croquis de l'utilisateur ; éléments dessinés : …) », et
// écrit le repère en TÊTE d'un élément de liste, suivi d'un séparateur et
// d'une description. Le repère et le séparateur sont retirés, le texte qui
// suit est gardé, l'image est posée après le bloc de premier niveau.
function summarize(
  text: string,
  attachmentIds: ReadonlyArray<string | null | undefined>,
  soleUnnumbered?: string,
): JSONContent {
  return replaceImageMarkers(
    md2json(isolateImageMarkers(extractNoteMarks(text).text), {
      stripRemoteImages: true,
    }),
    attachmentIds,
    soleUnnumbered,
  );
}

const image = (attachmentId: string) => ({
  type: "image",
  attrs: { attachmentId },
});

const paragraph = (text: string) => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const list = (...texts: string[]) => ({
  type: "bulletList",
  content: texts.map((text) => ({
    type: "listItem",
    content: [paragraph(text)],
  })),
});

const lastOf = <T>(items: T[]): T => items[items.length - 1]!;

const textOf = (node: JSONContent): string =>
  node.text ?? (node.content ?? []).map(textOf).join("");

// Sortie exacte du vrai serveur de test (G1073, reponse-03.txt).
const REPONSE_03 = `# Flux de la nouvelle architecture
- ⟦Phrase témoin G1073 : les postes envoient les notes au serveur interne avant mars.⟧
- Le serveur reçoit aussi l'audio, fait la transcription puis la synthèse, et la renvoie aux postes pour relecture et validation.
- ⟦Lina⟧ pilote le serveur interne, qui sera prêt ⟦avant mars⟧.
- [Image 1] : croquis Postes → Serveur, avec la question « Capacité du serveur ? ».

# Prochaines étapes
- ⟦Capacité du serveur⟧ : ⟦Alice⟧ retient la vérification ⟦au prochain point⟧, notamment si le serveur tient avec dix services.`;

describe("replaceImageMarkers, repère en tête suivi d'un séparateur", () => {
  it("places the sketch of the real answer after its list and keeps the description", () => {
    // Modèle sans vision : aucune image jointe, le croquis est désigné seul.
    const doc = summarize(REPONSE_03, [], "dessin-1.png");
    const content = doc.content!;
    const at = content.findIndex((node) => node.type === "image");

    expect(content[at]).toEqual(image("dessin-1.png"));
    expect(content[at - 1]?.type).toBe("bulletList");
    expect(textOf(lastOf(content[at - 1]!.content!))).toBe(
      "croquis Postes → Serveur, avec la question « Capacité du serveur ? ».",
    );
    expect(content[at + 1]?.type).toBe("heading");
    expect(JSON.stringify(doc)).not.toContain("[Image");
    expect(content.filter((node) => node.type === "image")).toHaveLength(1);
  });

  it("reads a dash separator in a list item", () => {
    expect(
      summarize("- Intro\n- [Image 1] — Le schéma des postes.", ["a.png"])
        .content,
    ).toEqual([list("Intro", "Le schéma des postes."), image("a.png")]);
  });

  it("reads an en dash and a hyphen too", () => {
    expect(
      summarize("[Image 1] – Postes.\n\n[Image 2] - Serveur.", [
        "a.png",
        "b.png",
      ]).content,
    ).toEqual([
      paragraph("Postes."),
      image("a.png"),
      paragraph("Serveur."),
      image("b.png"),
    ]);
  });

  it("places the image after a top-level paragraph", () => {
    expect(
      summarize("Avant.\n\n[Image 1] : Le schéma montre les postes.", ["a.png"])
        .content,
    ).toEqual([
      paragraph("Avant."),
      paragraph("Le schéma montre les postes."),
      image("a.png"),
    ]);
  });

  it("places two images after their list, in order", () => {
    expect(
      summarize("- [Image 1] : Postes.\n- [Image 2] : Serveur.", [
        "a.png",
        "b.png",
      ]).content,
    ).toEqual([list("Postes.", "Serveur."), image("a.png"), image("b.png")]);
  });

  it("removes a list item left empty", () => {
    expect(summarize("- Intro\n- [Image 1] :", ["a.png"]).content).toEqual([
      list("Intro"),
      image("a.png"),
    ]);
  });

  it("is idempotent", () => {
    const once = summarize("- [Image 1] : Postes.", ["a.png"]);
    expect(replaceImageMarkers(once, ["a.png"])).toEqual(once);
  });

  it("leaves a marker followed by text without separator as text", () => {
    expect(
      summarize("[Image 1] montre les postes.", ["a.png"]).content,
    ).toEqual([paragraph("[Image 1] montre les postes.")]);
  });

  it("never reads a marker in code", () => {
    const inline = summarize("`[Image 1] : Postes.`", ["a.png"]);
    expect(JSON.stringify(inline)).toContain("[Image 1] : Postes.");
    expect(JSON.stringify(inline)).not.toContain("a.png");

    const fenced = summarize("```\n[Image 1] : Postes.\n```", ["a.png"]);
    expect(JSON.stringify(fenced)).toContain("[Image 1] : Postes.");
    expect(JSON.stringify(fenced)).not.toContain("a.png");
  });

  it("counts a leading marker for the single sketch rule", () => {
    // Deux repères, un en tête et un seul sur sa ligne : la règle reste.
    expect(
      summarize("[Image 1] : Postes.\n\n[Image 1]", [], "dessin-1.png").content,
    ).toEqual([paragraph("Postes.")]);
  });
});
