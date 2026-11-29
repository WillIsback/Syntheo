import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";

import { noteContentToPortableMarkdown } from "~/session/summary-markdown";

const TRICKY_LINKS =
  "Voir [a [b] c](u) puis [x](y (z)), [](e), [f](), [g] (h), [i](j\nk) et [l]](m)";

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

  // Sorties du lot (règle `/\[([^\]]+)\]\(([^)]+)\)/g`) : crochet imbriqué,
  // parenthèse dans l'adresse, texte ou adresse vide, saut de ligne.
  it("lit les liens comme la règle du lot", () => {
    expect(markdownToText(TRICKY_LINKS)).toBe(
      "Voir [a [b] c](u) puis x (y (z)), [](e), [f](), [g] (h), i (j\nk) et [l]](m)",
    );
  });

  it("garde séparé un élément de liste réduit à une image jointe sans texte", () => {
    expect(markdownToText("- ![](attachment://x)\n- Suite")).toBe(
      "• \n• Suite",
    );
  });

  it("rend les images sans jeton quand le texte contient les caractères réservés", () => {
    expect(
      markdownToText("\uE000 ![Plan](attachment://p.png) \\# x \uE001"),
    ).toBe("\uE000 Plan \\# x \uE001");
    expect(markdownToOrg("\uE001 ![Plan](attachment://p.png) **g**")).toBe(
      "\uE001 [[attachment://p.png][Plan]] *g*",
    );
  });

  it("garde l'adresse web d'une image au texte alternatif vide", () => {
    expect(
      markdownToText(
        'Avant\n\n![](https://exemple.org/mon plan.png "char-editor-width=80")\n\nAprès',
      ),
    ).toBe("Avant\n\nhttps://exemple.org/mon plan.png\n\nAprès");
    expect(markdownToText("![](data:image/png;base64,AAAA)")).toBe("");
  });
});

// Issue 807 : le texte du .txt est rendu sans les échappements que json2md
// ajoute, et un caractère échappé n'est lu par aucune règle (titre, puce,
// emphase).
describe("markdownToText : caractères échappés", () => {
  const image = (alt: string) =>
    JSON.stringify({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Avant" }] },
        { type: "image", attrs: { src: null, alt } },
      ],
    });

  it("rend le texte alternatif d'une image sans adresse tel qu'écrit", () => {
    for (const alt of ["# Organigramme", "- Étape 1", "*x*", "1. Suite"]) {
      expect(markdownToText(noteContentToPortableMarkdown(image(alt)))).toBe(
        `Avant\n\n${alt}`,
      );
    }
  });

  it("rend un texte saisi sans barres obliques ni règle appliquée", () => {
    expect(markdownToText("\\# Titre\n\\- point\n\\*x\\* snake\\_case")).toBe(
      "# Titre\n- point\n*x* snake_case",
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

  it("lit les liens comme la règle du lot", () => {
    expect(markdownToOrg(TRICKY_LINKS)).toBe(
      "Voir [a [b] c](u) puis [[y (z][x]]), [](e), [f](), [g] (h), [[j\nk][i]] et [l]](m)",
    );
  });

  it("écrit un lien Org simple pour une image dans un lien", () => {
    expect(
      markdownToOrg("[![Logo](https://x.org/l.png)](https://x.org) fin"),
    ).toBe("[[https://x.org][Logo]] fin");
    expect(markdownToOrg("[![](attachment://l.png)](https://x.org)")).toBe(
      "[[https://x.org]]",
    );
  });
});
