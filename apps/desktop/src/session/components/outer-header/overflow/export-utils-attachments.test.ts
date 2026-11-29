import { describe, expect, it } from "vitest";

import {
  markdownToExportMarkdown,
  markdownToOrg,
  markdownToText,
} from "./export-utils";

// Issue 807, décision 0.8.4 : dans les exports .md et .org, une image jointe
// sort avec son texte alternatif seul, sans adresse attachment:// ni titre
// technique `char-editor-width`, comme dans le .txt. Sans texte alternatif,
// elle ne laisse rien : une image seule dans son paragraphe disparaît avec
// lui, un élément de liste réduit à l'image reste un élément vide.
const CASES: Array<{
  name: string;
  input: string;
  text: string;
  markdown: string;
  org: string;
}> = [
  {
    name: "image avec texte alternatif",
    input:
      'Voir ![Tableau des ventes](attachment://ventes%201.png "char-editor-width=80") ici',
    text: "Voir Tableau des ventes ici",
    markdown: "Voir Tableau des ventes ici",
    org: "Voir Tableau des ventes ici",
  },
  {
    name: "image sans texte alternatif dans son paragraphe",
    input:
      'Avant\n\n![](attachment://photo.jpg "char-editor-width=80")\n\nAprès',
    text: "Avant\n\nAprès",
    markdown: "Avant\n\nAprès",
    org: "Avant\n\nAprès",
  },
  {
    name: "image sans texte alternatif dans une phrase",
    input: "A ![](attachment://photo.jpg) B",
    text: "A  B",
    markdown: "A  B",
    org: "A  B",
  },
  {
    name: "images sans texte alternatif en tête et en fin",
    input:
      "![](attachment://a.png)\n\n![](attachment://b.png)\n\nMilieu\n\n![](attachment://c.png)",
    text: "Milieu",
    markdown: "Milieu",
    org: "Milieu",
  },
  {
    name: "image sans texte alternatif sur une ligne entre deux autres",
    input: "A\n![](attachment://x.png)\nB",
    text: "A\n\nB",
    markdown: "A\n\nB",
    org: "A\n\nB",
  },
  {
    name: "deux images sans texte alternatif à la suite, entre deux paragraphes",
    input: "A\n\n![](attachment://x.png)\n\n![](attachment://y.png)\n\nB",
    text: "A\n\nB",
    markdown: "A\n\nB",
    org: "A\n\nB",
  },
  {
    name: "trois images sans texte alternatif sur des lignes qui se suivent",
    input:
      "A\n![](attachment://x.png)\n![](attachment://y.png)\n![](attachment://z.png)\nB",
    text: "A\n\nB",
    markdown: "A\n\nB",
    org: "A\n\nB",
  },
  {
    name: "deux images sans texte alternatif à la suite, en fin de texte",
    input: "A\n\n![](attachment://x.png)\n\n![](attachment://y.png)\n\n",
    text: "A",
    markdown: "A",
    org: "A",
  },
  {
    name: "trois images sans texte alternatif à la suite, en fin de texte",
    input:
      "A\n![](attachment://x.png)\n\n![](attachment://y.png)\n![](attachment://z.png)",
    text: "A",
    markdown: "A",
    org: "A",
  },
  {
    name: "élément de liste réduit à une image sans texte alternatif",
    input: "- ![](attachment://x.png)\n- Suite",
    text: "• \n• Suite",
    markdown: "- \n- Suite",
    org: "- \n- Suite",
  },
  {
    name: "élément de liste avec image et texte alternatif",
    input: '- ![Plan](attachment://p.png "char-editor-width=50")\n- Suite',
    text: "• Plan\n• Suite",
    markdown: "- Plan\n- Suite",
    org: "- Plan\n- Suite",
  },
];

describe("exports .md et .org : image jointe", () => {
  it.each(CASES)("$name", ({ input, text, markdown, org }) => {
    expect(markdownToText(input)).toBe(text);
    expect(markdownToExportMarkdown(input)).toBe(markdown);
    expect(markdownToOrg(input)).toBe(org);
  });

  it("garde le texte alternatif échappé en Markdown, sans crochets en Org", () => {
    const input = "![Prix \\[HT\\] \\*](attachment://p.png)";
    expect(markdownToExportMarkdown(input)).toBe("Prix \\[HT\\] \\*");
    expect(markdownToOrg(input)).toBe("Prix (HT) *");
  });

  it("garde le lien qui entoure une image jointe, avec son texte alternatif", () => {
    expect(
      markdownToExportMarkdown(
        '[![Logo](attachment://l.png "char-editor-width=30")](https://exemple.org)',
      ),
    ).toBe("[Logo](https://exemple.org)");
    expect(
      markdownToOrg("[![Logo](attachment://l.png)](https://exemple.org)"),
    ).toBe("[[https://exemple.org][Logo]]");
    expect(
      markdownToExportMarkdown(
        "[![](attachment://l.png)](https://exemple.org)",
      ),
    ).toBe("[](https://exemple.org)");
    expect(
      markdownToOrg("[![](attachment://l.png)](https://exemple.org)"),
    ).toBe("[[https://exemple.org]]");
  });

  // Une image écrite dans du code n'est pas lue. En Org (comme en .txt),
  // les règles du lien et du code en ligne s'appliquent au code, comme
  // avant : seule l'image jointe n'y est pas réduite à son texte alternatif.
  it("laisse une image jointe écrite dans du code telle quelle", () => {
    const block =
      '```\n![Plan](attachment://p.png "t")\n\n\n![](attachment://q.png)\n```';
    expect(markdownToExportMarkdown(block)).toBe(block);
    expect(markdownToOrg(block)).toBe(
      '``~\n![[attachment://p.png "t"][Plan]]\n\n\n![](attachment://q.png)\n~``',
    );
    expect(
      markdownToExportMarkdown("Voir `![Plan](attachment://p.png)` fin"),
    ).toBe("Voir `![Plan](attachment://p.png)` fin");
    expect(markdownToOrg("Voir `![Plan](attachment://p.png)` fin")).toBe(
      "Voir ~![[attachment://p.png][Plan]]~ fin",
    );
  });

  it("ne touche ni aux images distantes ni au reste du Markdown", () => {
    const input =
      '# Titre\n\n![Plan](https://exemple.org/p.png "char-editor-width=80")\n\n\n\n**gras** \\*';
    expect(markdownToExportMarkdown(input)).toBe(input);
  });
});
