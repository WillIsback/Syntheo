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

// Image en Org : lien vers sa destination, avec le texte alternatif pour
// description. Sans destination, ou pour une image `data:` (illisible dans un
// fichier texte), le texte alternatif seul. Le lien est remis après les règles
// de gras, qui ne touchent donc pas à l'adresse (`plan__v2__final.png`).
function orgImage(image: MarkdownImage): string {
  // Une description Org ne peut pas contenir de crochets.
  const alt = unescapeMarkdown(image.rawAlt)
    .replace(/\[/g, "(")
    .replace(/\]/g, ")");
  const destination = imageDestination(image.rawDestination);
  if (!destination || /^data:/i.test(destination)) return alt;
  return alt ? `[[${destination}][${alt}]]` : `[[${destination}]]`;
}

export function markdownToOrg(content: string): string {
  const headed = content.replace(/^(#{1,6})\s+/gm, (_match, hashes: string) => {
    return `${"*".repeat(hashes.length)} `;
  });
  const { text, restore } = protectMarkdownImages(headed, orgImage);
  return restore(
    replaceMarkdownLinks(
      text,
      (label, destination) => `[[${destination}][${label}]]`,
    )
      .replace(/\*\*(.*?)\*\*/g, "*$1*")
      .replace(/__(.*?)__/g, "*$1*")
      .replace(/`([^`]+)`/g, "~$1~"),
  ).trim();
}
