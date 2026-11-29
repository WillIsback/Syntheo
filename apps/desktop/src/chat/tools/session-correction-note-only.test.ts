import { describe, expect, it } from "vitest";

import {
  image,
  images,
  nextDoc,
  note,
  paragraph,
  plan,
  REFUSED_BY_NOTE,
} from "./session-correction-test-helpers";

// Correction d'une synthèse qui porte une pastille d'application ou un lien
// de note (issue 839). json2md les rend désormais en texte : réécrire le corps
// depuis ce Markdown changerait la pastille en lien et le lien de note en
// paragraphe, sans que la garde des images le voie. Rien n'est écrit ; si le
// texte y figure, la synthèse est signalée comme non corrigeable par son
// propre contenu, pour que le modèle ne réessaie pas à l'identique.

const APP_LINK = {
  type: "appLink",
  attrs: {
    provider: "github",
    kind: "issue",
    url: "https://github.com/lumen-labs/atelier/issues/12",
    owner: "lumen-labs",
    repo: "atelier",
    number: 12,
  },
};

const SESSION = {
  type: "session",
  attrs: { sessionId: "note-2", status: "todo", checked: false },
  content: [paragraph("Revue du jeudi")],
};

const ATTACHED = { attachmentId: "a.png", alt: "a", editorWidth: 40 };

const NOTHING_WRITTEN = { changes: [], updates: [] };

function withAppLink() {
  return {
    type: "paragraph",
    content: [
      { type: "text", text: "Voir Lumen " },
      APP_LINK,
      { type: "text", text: " avant jeudi" },
    ],
  };
}

describe("correctSummaryBody with note-only nodes", () => {
  it("writes nothing for a summary with an app link", () => {
    expect(plan(note([withAppLink()]), "Lumen", "Lumière")).toEqual(
      REFUSED_BY_NOTE,
    );
  });

  it("writes nothing for a summary with a note link", () => {
    const source = note([paragraph("Avec Lumen."), SESSION]);

    expect(plan(source, "Lumen", "Lumière")).toEqual(REFUSED_BY_NOTE);
  });

  it("writes nothing for a summary with an app link and an attached image", () => {
    const source = note([withAppLink(), image(ATTACHED)]);

    expect(plan(source, "Lumen", "Lumière")).toEqual(REFUSED_BY_NOTE);
  });

  it("writes nothing for a summary with a note link and an attached image", () => {
    const source = note([paragraph("Avec Lumen."), SESSION, image(ATTACHED)]);

    expect(plan(source, "Lumen", "Lumière")).toEqual(REFUSED_BY_NOTE);
  });

  it("reports text absent from a summary with a link as not found", () => {
    const source = note([withAppLink(), SESSION, image(ATTACHED)]);

    expect(plan(source, "Orion", "Lumière")).toEqual(NOTHING_WRITTEN);
  });

  it("still corrects the same summary without these nodes", () => {
    const source = note([paragraph("Voir Lumen avant jeudi"), image(ATTACHED)]);

    const doc = nextDoc(plan(source, "Lumen", "Lumière"));

    expect(JSON.stringify(doc)).toContain("Voir Lumière avant jeudi");
    expect(images(doc)).toEqual([{ ...ATTACHED, title: null }]);
  });

  it("still corrects a summary without image nor these nodes", () => {
    const result = plan(note([paragraph("Avec Lumen.")]), "Lumen", "Lumière");

    expect(result.changes).toEqual([
      { enhancedNoteId: "note-1", title: "Synthèse", replacements: 1 },
    ]);
    expect(JSON.stringify(nextDoc(result))).toContain("Avec Lumière.");
  });
});
