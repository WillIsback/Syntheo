import { markdownSegments } from "~/session/proposal-markdown-scan";

// HTML d'une proposition montré en texte à la relecture (issue 864).
// md2json (markdown-it, `html: false`) écrit le HTML comme du texte, alors
// que la relecture le lit (remark puis rehype-raw) : un commentaire y était
// caché, puis visible dans la note. Chaque « < » qui ouvrirait du HTML pour
// remark (commentaire, instruction, déclaration, balise) est échappé, hors
// code : la relecture montre alors le texte que md2json enregistre.
//
// Pas touchés : un lien automatique (`<https://…>`, `<nom@exemple.test>`),
// que les deux lisent comme un lien, et une adresse entre chevrons
// (`[a](<adresse>)`).

const HTML_START = /<(?=[!?/]|[A-Za-z][A-Za-z0-9-]*(?:[\s/>]|$))/g;

function escapedAt(text: string, index: number): boolean {
  let backslashes = 0;
  for (let at = index - 1; at >= 0 && text[at] === "\\"; at -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

export function htmlAsText(markdown: string): string {
  if (!markdown.includes("<")) return markdown;
  return markdownSegments(markdown)
    .map((segment) =>
      segment.code
        ? segment.text
        : segment.text.replace(HTML_START, (match, offset: number, text) =>
            escapedAt(text, offset) || text.slice(offset - 2, offset) === "]("
              ? match
              : "\\<",
          ),
    )
    .join("");
}
