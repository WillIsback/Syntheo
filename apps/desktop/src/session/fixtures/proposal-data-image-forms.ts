// Fixture de tests, hors code de production. Formes d'image `data:` que le
// motif d'image du rapprochement ne lit pas (issue 800), partagées par les
// tests du document écrit et du rendu de la relecture. md2json les lit comme
// des images ; la règle « une image `data:` proposée n'entre que si la note
// porte déjà la même adresse » est donc posée sur le document, pas seulement
// sur le Markdown.

export const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

export const UNREAD_DATA_IMAGE_FORMS: Array<[string, string, string]> = [
  [
    "brackets on two levels in the alt text",
    `![Graphique [a [b]]](${PIXEL})`,
    "Graphique",
  ],
  ["a title in parentheses", `![Graphique](${PIXEL} (titre))`, "Graphique"],
  [
    "paired parentheses in the address",
    "![Graphique](data:image/png;base64,iVBO(Rw)0KGgo=)",
    "Graphique",
  ],
  ["an alt text on two lines", `![Graphique\nsuite](${PIXEL})`, "Graphique"],
  [
    "a title on two lines",
    `![Graphique](${PIXEL} "titre\nsuite")`,
    "Graphique",
  ],
  [
    "a fenced block opened in a quote and never closed",
    `> \`\`\`\n> code\n\n![Graphique](${PIXEL})`,
    "Graphique",
  ],
  [
    "a fence indented by four spaces",
    `    \`\`\`\n\n![Graphique](${PIXEL})`,
    "Graphique",
  ],
];
