import { i18n } from "@lingui/core";
import { afterEach, describe, expect, it, vi } from "vitest";

import { diagramAlt } from "./labels";

import { messages as frenchMessages } from "~/i18n/locales/fr/messages";

// Issue 987 (c) : la ponctuation du texte de remplacement suit la langue,
// avec l'espace insécable avant « : » en français. Vrai catalogue.
vi.unmock("@lingui/core");
vi.unmock("@lingui/core/macro");

const MODEL = {
  type: "flux" as const,
  title: "",
  direction: "droite" as const,
  groups: [],
  nodes: [
    { id: "a", label: "Postes", source: "croquis" as const },
    { id: "b", label: "Serveur", source: "croquis" as const },
  ],
  links: [],
};

afterEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

describe("texte de remplacement du schéma", () => {
  it("en français : espace insécable avant les deux-points", () => {
    i18n.load("fr", frenchMessages);
    i18n.activate("fr");
    expect(diagramAlt(MODEL, { provisional: true })).toBe(
      "Schéma provisoire : Postes, Serveur",
    );
    expect(diagramAlt(MODEL)).toBe("Schéma mis au propre : Postes, Serveur");
  });

  it("en anglais : pas d'espace avant les deux-points", () => {
    i18n.load("en", {});
    i18n.activate("en");
    expect(diagramAlt(MODEL)).toBe("Tidied-up diagram: Postes, Serveur");
  });
});

// QA 0.10.0-12 (point 4) : un retour à la ligne dans ![alt](…) peut casser
// l'image dans le Markdown de la note ; il devient une espace.
describe("texte de remplacement sur une ligne", () => {
  it("remplace les retours à la ligne des libellés par des espaces", () => {
    const alt = diagramAlt({
      ...MODEL,
      nodes: [{ id: "a", label: "Depot\nTexas", source: "croquis" as const }],
    });
    expect(alt).toBe("Tidied-up diagram: Depot Texas");
  });
});
