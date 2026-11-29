import {
  imageDestination,
  type MarkdownImage,
  protectMarkdownImages,
  replaceMarkdownLinks,
  unescapeMarkdown,
} from "./markdown-images";

// Image en texte : son texte alternatif seul (issue 807). Sans texte
// alternatif, son adresse web, lisible comme celle d'un lien ; rien pour une
// pièce jointe (`attachment://`) ou une image `data:`, illisibles hors de
// Syntheo. Le rendu est remis après les règles de titres, puces et numéros,
// qui ne le rognent donc pas en début de ligne.
function textImage(image: MarkdownImage): string {
  const alt = unescapeMarkdown(image.rawAlt);
  if (alt) return alt;
  const destination = imageDestination(image.rawDestination);
  return /^https?:\/\//i.test(destination) ? destination : "";
}

// Puce ou numéro en début de ligne, précédé de blancs qui peuvent couvrir des
// lignes vides (lecture des anciennes règles `^\s*[-*+]\s+` et
// `^\s*\d+\.\s+`). Les blancs sont consommés même sans puce, sinon chaque
// ligne vide d'une longue suite les relisait jusqu'au bout : temps quadratique.
const LINE_BULLET = /^\s*([-*+]\s+)?/gm;
const LINE_NUMBER = /^\s*(\d+\.\s+)?/gm;

export function markdownToText(content: string): string {
  // L'image passe avant les liens, sinon le `!` et le titre restent. Les
  // caractères échappés sont rendus sans barre oblique, après toutes les
  // règles : aucune ne les lit (`\# Titre`, `\*x\*`).
  const { text, restore } = protectMarkdownImages(content, textImage, {
    escapes: true,
  });
  return restore(
    replaceMarkdownLinks(
      text.replace(/^#{1,6}\s+/gm, ""),
      (label, destination) => `${label} (${destination})`,
    )
      .replace(LINE_BULLET, (match, bullet?: string) => (bullet ? "• " : match))
      .replace(LINE_NUMBER, (match, number?: string) => (number ? "" : match))
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/\*(.*?)\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .replace(/_(.*?)_/g, "$1")
      .replace(/`([^`]+)`/g, "$1"),
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Une description Org ne peut pas contenir de crochets.
function orgAlt(image: MarkdownImage): string {
  return unescapeMarkdown(image.rawAlt).replace(/\[/g, "(").replace(/\]/g, ")");
}

// Image en Org : lien vers sa destination, avec le texte alternatif pour
// description. Sans destination, ou pour une image `data:` (illisible dans un
// fichier texte), le texte alternatif seul. Le lien est remis après les règles
// de gras, qui ne touchent donc pas à l'adresse (`plan__v2__final.png`).
function orgImage(image: MarkdownImage): string {
  const alt = orgAlt(image);
  const destination = imageDestination(image.rawDestination);
  if (!destination || /^data:/i.test(destination)) return alt;
  return alt ? `[[${destination}][${alt}]]` : `[[${destination}]]`;
}

export function markdownToOrg(content: string): string {
  // Images et code lus avant la règle des titres, dont les blancs peuvent
  // avaler une fin de ligne (« #\n``` » perdait la clôture d'un bloc).
  const { text, restore } = protectMarkdownImages(content, orgImage);
  // Une image dans un lien n'y laisse que son texte alternatif : un lien Org
  // ne peut pas en contenir un autre.
  const link = (label: string, destination: string) => {
    const description = restore(label, orgAlt);
    return description
      ? `[[${destination}][${description}]]`
      : `[[${destination}]]`;
  };
  const headed = text.replace(/^(#{1,6})\s+/gm, (_match, hashes: string) => {
    return `${"*".repeat(hashes.length)} `;
  });
  return restore(
    replaceMarkdownLinks(headed, link)
      .replace(/\*\*(.*?)\*\*/g, "*$1*")
      .replace(/__(.*?)__/g, "*$1*")
      .replace(/`([^`]+)`/g, "~$1~"),
  ).trim();
}
