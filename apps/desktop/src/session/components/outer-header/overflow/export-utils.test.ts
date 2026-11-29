import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";

// Issue 807 : une image ne laisse plus de `!`, d'adresse vide ni de titre
// technique `char-editor-width` dans les exports texte et Org.
describe("markdownToText : images", () => {
  it("garde le seul texte alternatif d'une image jointe", () => {
    const text = markdownToText(
      'Voir ![Tableau des ventes](attachment://ventes%201.png "char-editor-width=80") ici',
    );

    expect(text).toBe("Voir Tableau des ventes ici");
  });

  it("retire une image au texte alternatif vide", () => {
    expect(
      markdownToText(
        'Avant\n\n![](attachment://photo.jpg "char-editor-width=80")\n\nAprès',
      ),
    ).toBe("Avant\n\nAprès");
  });

  it("retire une image sans adresse, avec ou sans titre", () => {
    expect(markdownToText("A ![]() B")).toBe("A  B");
    expect(markdownToText('![Schéma]( "char-editor-width=80")')).toBe("Schéma");
    expect(markdownToText("![Schéma](<>)")).toBe("Schéma");
  });

  it("rend le texte alternatif échappé sans ses barres obliques", () => {
    expect(markdownToText("![Prix \\[HT\\]](attachment://p.png)")).toBe(
      "Prix [HT]",
    );
  });

  it("retire le titre technique d'une image dont l'adresse contient une espace", () => {
    expect(
      markdownToText(
        'Voir ![Plan](https://exemple.org/mon plan.png "char-editor-width=80") ici',
      ),
    ).toBe("Voir Plan ici");
  });

  it("traite l'image avant le lien qui l'entoure", () => {
    expect(
      markdownToText(
        "[![Logo](https://exemple.org/l.png)](https://exemple.org)",
      ),
    ).toBe("Logo (https://exemple.org)");
  });

  it("ne change pas les liens", () => {
    expect(markdownToText("[Le site](https://exemple.org)")).toBe(
      "Le site (https://exemple.org)",
    );
  });
});

describe("markdownToOrg : images", () => {
  it("écrit un lien Org vers l'image, sans titre technique", () => {
    expect(
      markdownToOrg(
        '![Tableau des ventes](attachment://ventes%201.png "char-editor-width=80")',
      ),
    ).toBe("[[attachment://ventes%201.png][Tableau des ventes]]");
  });

  it("écrit un lien sans description pour un texte alternatif vide", () => {
    expect(markdownToOrg("![](attachment://photo.jpg 'Légende')")).toBe(
      "[[attachment://photo.jpg]]",
    );
  });

  it("garde le texte alternatif seul sans adresse ou pour une image en data:", () => {
    expect(markdownToOrg("![Schéma]()")).toBe("Schéma");
    expect(markdownToOrg("A ![]() B")).toBe("A  B");
    expect(markdownToOrg("![Graphe](data:image/png;base64,AAAA)")).toBe(
      "Graphe",
    );
  });

  it("écrit un lien Org sans titre technique quand l'adresse contient une espace", () => {
    expect(
      markdownToOrg(
        '![Plan](https://exemple.org/mon plan.png "char-editor-width=80")',
      ),
    ).toBe("[[https://exemple.org/mon plan.png][Plan]]");
  });

  it("garde un lien Org valide quand le texte alternatif a des crochets", () => {
    expect(markdownToOrg("![Prix \\[HT\\]](attachment://p.png)")).toBe(
      "[[attachment://p.png][Prix (HT)]]",
    );
  });

  it("ne change pas les liens", () => {
    expect(markdownToOrg("[Le site](https://exemple.org)")).toBe(
      "[[https://exemple.org][Le site]]",
    );
  });
});
