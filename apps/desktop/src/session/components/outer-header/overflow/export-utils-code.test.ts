import { describe, expect, it } from "vitest";

import { markdownToOrg, markdownToText } from "./export-utils";

import { noteContentToPortableMarkdown } from "~/session/summary-markdown";

// Issue 807 : json2md n'échappe pas le code (en ligne ou en bloc). Le .txt en
// rend le contenu tel quel, comme avant la reprise des exports : ni
// échappement retiré, ni image réduite à son texte alternatif : il sort comme
// sur le lot, à l'octet près.
describe("markdownToText : code laissé tel qu'écrit", () => {
  it("garde les barres obliques du code en ligne", () => {
    expect(markdownToText("Partage `\\\\serveur\\partage` ici")).toBe(
      "Partage \\\\serveur\\partage ici",
    );
    expect(markdownToText('Code `"a\\"b"` fin')).toBe('Code "a\\"b" fin');
    expect(markdownToText("Fichiers `C:\\_tmp\\*.log`")).toBe(
      "Fichiers C:\\_tmp\\*.log",
    );
    // Hors du code, le caractère échappé perd sa barre oblique.
    expect(markdownToText("`C:\\_tmp\\*.log` et \\*x\\*")).toBe(
      "C:\\_tmp\\*.log et *x*",
    );
  });

  it("garde les barres obliques d'un bloc de code", () => {
    expect(markdownToText("```\ngrep -E 'v[0-9]+\\.[0-9]+' f\n```")).toBe(
      "``\ngrep -E 'v[0-9]+\\.[0-9]+' f\n``",
    );
  });

  it("ne lit pas d'image dans du code", () => {
    expect(
      markdownToText(
        "Voir `![Plan](attachment://p.png)` et ![Logo](https://x/l.png)",
      ),
    ).toBe("Voir !Plan (attachment://p.png) et Logo");
    expect(markdownToText('```\n![Plan](attachment://p.png "t")\n```')).toBe(
      '``\n!Plan (attachment://p.png "t")\n``',
    );
    expect(markdownToOrg("Voir `![Plan](attachment://p.png)`")).toBe(
      "Voir ~![[attachment://p.png][Plan]]~",
    );
    // La règle des titres de l'Org avale la fin de la ligne « # » : le code
    // est repéré avant elle.
    expect(markdownToOrg("```\n#\n![a](u)\n```")).toBe("``~\n* ![[u][a]]\n~``");
  });

  it("garde la barre oblique d'un code de cellule de tableau", () => {
    expect(markdownToText("| H |\n| --- |\n| `a \\| b` |")).toBe(
      "| H |\n| --- |\n| a \\| b |",
    );
  });

  it("ne ferme pas un bloc sur une clôture indentée de quatre espaces", () => {
    expect(
      markdownToText("```\ncode \\*\n    ```\nencore \\* code\n```\naprès \\*"),
    ).toBe("``\ncode \\*\n    `\nencore \\* code\n``\naprès *");
  });

  it("ferme un bloc de code d'élément de liste ou de citation", () => {
    expect(
      markdownToText("- point\n\n  ```\n  a \\* b\n  ```\n\n  suite \\*"),
    ).toBe("• point\n\n  ``\n  a \\* b\n  ``\n\n  suite *");
    expect(markdownToText("> ```\n> a \\* b\n> ```\n>\n> suite \\*")).toBe(
      "> ``\n> a \\* b\n> ``\n>\n> suite *",
    );
  });

  // Ni le libellé d'une mention (balise HTML, prioritaire sur le code selon
  // CommonMark) ni l'adresse d'un lien ne sont échappés par json2md : un
  // accent grave qu'ils contiennent n'ouvre ni ne ferme de code en ligne.
  it("ne lit pas de code dans une mention ou l'adresse d'un lien", () => {
    expect(
      markdownToText(
        '<mention data-id="i" data-type="session" data-label="a`b\\!"></mention> voir `C:\\_tmp\\*.log` fin \\*',
      ),
    ).toBe(
      '<mention data-id="i" data-type="session" data-label="ab\\!"></mention> voir C:\\_tmp\\*.log` fin *',
    );
    expect(
      markdownToText("[lien](https://e.org/a`b) voir `C:\\_tmp\\*.log` \\*"),
    ).toBe("lien (https://e.org/ab) voir C:\\_tmp\\*.log` *");
    expect(
      markdownToText(
        "[lien](https://e.org/a`b) voir `![P](attachment://p.png)`",
      ),
    ).toBe("lien (https://e.org/ab) voir !P (attachment://p.png)`");
  });

  it("rend le code d'une note comme le lot, texte échappé autour", () => {
    const markdown = noteContentToPortableMarkdown(
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Lancer *vite* " },
              {
                type: "text",
                text: "dir C:\\_tmp\\*.log ![a](b)",
                marks: [{ type: "code" }],
              },
            ],
          },
          {
            type: "codeBlock",
            attrs: { language: "sh" },
            content: [{ type: "text", text: "echo \\# \\\\x" }],
          },
        ],
      }),
    );

    expect(markdownToText(markdown)).toBe(
      "Lancer *vite* dir C:\\_tmp\\*.log !a (b)\n\n``sh\necho \\# \\\\x\n``",
    );
  });
});

// Règles de clôture des blocs délimités et du code en ligne (markdown-code.ts).
// Chaque cas met une barre oblique inverse dans le code et une image jointe
// après lui : une clôture mal lue rend le code au texte (barre retirée) ou
// laisse le bloc ouvert sur l'image (écrite au lieu de son texte alternatif).
// Le code sort comme sur le lot d'avant la reprise des exports (0b0f6c6d).
describe("markdownToText : clôture du code", () => {
  const plan = "\n\n![Plan](attachment://p.png)";

  it("ne ferme un bloc que sur le même caractère", () => {
    expect(markdownToText(`~~~\na \\* b\n\`\`\`\nc \\* d\n~~~${plan}`)).toBe(
      "~~~\na \\* b\n```\nc \\* d\n~~~\n\nPlan",
    );
    expect(markdownToText(`\`\`\`\na \\* b\n~~~\nc \\* d\n\`\`\`${plan}`)).toBe(
      "``\na \\* b\n~~~\nc \\* d\n``\n\nPlan",
    );
  });

  // json2md allonge la clôture d'un bloc qui contient « ``` »
  // (packages/editor/src/markdown/serializer.ts).
  it("ne ferme pas un bloc sur une clôture plus courte", () => {
    const markdown = noteContentToPortableMarkdown(
      JSON.stringify({
        type: "doc",
        content: [
          {
            type: "codeBlock",
            content: [{ type: "text", text: "a \\* b\n```\nc \\* d" }],
          },
          { type: "image", attrs: { alt: "Plan", attachmentId: "p.png" } },
        ],
      }),
    );

    expect(markdown).toBe(
      '````\na \\* b\n```\nc \\* d\n````\n\n![Plan](attachment://p.png "char-editor-width=80")',
    );
    expect(markdownToText(markdown)).toBe(
      "```\na \\* b\n`\nc \\* d\n```\n\nPlan",
    );
  });

  it("ne ferme pas un bloc de citation sur une clôture hors citation", () => {
    expect(
      markdownToText(`> \`\`\`\n> a \\* b\n\`\`\`\n> c \\* d\n> \`\`\`${plan}`),
    ).toBe("> ``\n> a \\* b\n`\n> c \\* d\n> ``\n\nPlan");
  });

  it("garde un bloc non fermé jusqu'à la fin du texte", () => {
    expect(markdownToText(`Avant \\*\n\n\`\`\`\na \\* b${plan}`)).toBe(
      "Avant *\n\n```\na \\* b\n\n!Plan (attachment://p.png)",
    );
  });

  // Sur le lot, la règle d'emphase prenait l'étoile du code avec celle,
  // échappée, de la fin : « C:\_tmp\.log ».
  it("ferme un code en ligne sur une suite d'autant d'accents graves", () => {
    expect(
      markdownToText(`Voir \`\` a\`b C:\\_tmp\\*.log \`\` fin \\*${plan}`),
    ).toBe("Voir ` ab C:\\_tmp\\*.log `` fin *\n\nPlan");
  });

  // Clôture indentée de deux espaces de plus que l'ouverture, mesurés après
  // la marque de citation : elle ferme le bloc.
  it("ferme un bloc d'une liste dans une citation", () => {
    expect(
      markdownToText(
        `> - point\n>\n>   \`\`\`\n>   a \\* b\n>     \`\`\`\n>\n>   suite \\*${plan}`,
      ),
    ).toBe(
      "> - point\n>\n>   ``\n>   a \\* b\n>     ``\n>\n>   suite *\n\nPlan",
    );
  });
});
