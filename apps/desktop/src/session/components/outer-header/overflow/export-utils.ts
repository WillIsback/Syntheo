// `![alt](destination "titre")` tel qu'écrit par json2md (issue 807) :
// texte alternatif échappé, destination entre chevrons ou nue (parenthèses
// échappées), titre facultatif (souvent le titre technique
// `char-editor-width=NN`). La règle passe avant celle des liens, sinon le `!`
// et le titre restent dans la sortie. json2md n'échappe pas les espaces d'une
// adresse nue (image collée depuis du HTML) : la destination nue les accepte,
// au plus court, jusqu'au titre ou à la parenthèse fermante.
const MARKDOWN_IMAGE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(<(?:\\.|[^\\>\n])*>|(?:\\.|[^()\\\n])*?)(?:\s+(?:"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'))?\s*\)/g;

function unescapeMarkdown(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

function imageDestination(raw: string): string {
  const inner = raw.startsWith("<") ? raw.slice(1, -1) : raw;
  return unescapeMarkdown(inner).trim();
}

export function markdownToText(content: string): string {
  return (
    content
      // Image : texte alternatif seul (rien s'il est vide).
      .replace(MARKDOWN_IMAGE, (_match, alt: string) => unescapeMarkdown(alt))
      .replace(/^#{1,6}\s+/gm, "")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
      .replace(/^\s*[-*+]\s+/gm, "• ")
      .replace(/^\s*\d+\.\s+/gm, "")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/\*(.*?)\*/g, "$1")
      .replace(/__(.*?)__/g, "$1")
      .replace(/_(.*?)_/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

// Image en Org : lien vers sa destination, avec le texte alternatif pour
// description. Sans destination, ou pour une image `data:` (illisible dans un
// fichier texte), le texte alternatif seul.
function orgImage(_match: string, rawAlt: string, rawDest: string): string {
  // Une description Org ne peut pas contenir de crochets.
  const alt = unescapeMarkdown(rawAlt).replace(/\[/g, "(").replace(/\]/g, ")");
  const destination = imageDestination(rawDest);
  if (!destination || /^data:/i.test(destination)) return alt;
  return alt ? `[[${destination}][${alt}]]` : `[[${destination}]]`;
}

export function markdownToOrg(content: string): string {
  return content
    .replace(/^(#{1,6})\s+/gm, (_match, hashes: string) => {
      return `${"*".repeat(hashes.length)} `;
    })
    .replace(MARKDOWN_IMAGE, orgImage)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "[[$2][$1]]")
    .replace(/\*\*(.*?)\*\*/g, "*$1*")
    .replace(/__(.*?)__/g, "*$1*")
    .replace(/`([^`]+)`/g, "~$1~")
    .trim();
}
