import {
  imageDestination,
  type MarkdownImage,
  protectMarkdownImages,
  replaceMarkdownLinks,
  scanMarkdown,
  unescapeMarkdown,
} from "./markdown-images";

// Image jointe (`attachment://`) : son adresse ne se lit pas hors de Syntheo.
// Les exports .txt, .md et .org n'en gardent que le texte alternatif (issue
// 807) ; seules les sorties vers les agents (CLI, MCP, webhook) gardent
// l'adresse.
function isAttachment(image: MarkdownImage): boolean {
  return /^attachment:\/\//i.test(imageDestination(image.rawDestination));
}

// Image jointe sans texte alternatif, seule sur sa ligne : elle part avec
// les sauts de ligne qui l'entourent, ramenés à deux au plus, et à aucun en
// tête ou en fin de texte. Le .txt rend la même chose (image sans rendu, puis
// suites de sauts de ligne réduites et texte rogné). Ailleurs (phrase,
// élément de liste, lien), l'image ne laisse simplement rien. Le code n'est
// pas lu. Les sauts de ligne retirés s'additionnent sur une suite d'images
// et ne sont rendus qu'avant le texte gardé qui suit : plusieurs images à la
// suite laissent donc deux sauts de ligne au plus, comme une seule.
function dropBareAttachmentLines(content: string): string {
  let out = "";
  let last = 0;
  let removed = 0;
  const keep = (text: string) => {
    if (text === "") return;
    if (out !== "") out += "\n".repeat(Math.min(2, removed));
    out += text;
    removed = 0;
  };
  for (const image of scanMarkdown(content).images) {
    const alone =
      (image.start === 0 || content[image.start - 1] === "\n") &&
      (image.end === content.length || content[image.end] === "\n");
    if (!alone || image.rawAlt !== "" || !isAttachment(image)) continue;
    let start = image.start;
    while (start > last && content[start - 1] === "\n") start--;
    let end = image.end;
    while (content[end] === "\n") end++;
    keep(content.slice(last, start));
    removed += image.start - start + end - image.end;
    last = end;
  }
  keep(content.slice(last));
  return out;
}

/**
 * Markdown de l'export .md : une image jointe y devient son texte
 * alternatif, encore échappé (du Markdown), ou rien. Le reste, images
 * distantes comprises, est rendu tel qu'écrit.
 */
export function markdownToExportMarkdown(content: string): string {
  const source = dropBareAttachmentLines(content);
  let out = "";
  let last = 0;
  for (const image of scanMarkdown(source).images) {
    if (!isAttachment(image)) continue;
    out += source.slice(last, image.start) + image.rawAlt;
    last = image.end;
  }
  return out + source.slice(last);
}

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
// description. Sans destination, pour une image `data:` (illisible dans un
// fichier texte) ou jointe, le texte alternatif seul. Le lien est remis après
// les règles de gras, qui ne touchent donc pas à l'adresse
// (`plan__v2__final.png`).
function orgImage(image: MarkdownImage): string {
  const alt = orgAlt(image);
  const destination = imageDestination(image.rawDestination);
  if (!destination || /^data:/i.test(destination) || isAttachment(image)) {
    return alt;
  }
  return alt ? `[[${destination}][${alt}]]` : `[[${destination}]]`;
}

export function markdownToOrg(content: string): string {
  // Images et code lus avant la règle des titres, dont les blancs peuvent
  // avaler une fin de ligne (« #\n``` » perdait la clôture d'un bloc).
  const { text, restore } = protectMarkdownImages(
    dropBareAttachmentLines(content),
    orgImage,
  );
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
