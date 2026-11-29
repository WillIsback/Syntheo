import { summaryBodyToMarkdown } from "~/session/summary-markdown";

// Image Markdown dont l'adresse est une URL `data:` (forme nue ou entre
// chevrons, titre facultatif), telle qu'écrite par json2md. La forme nue
// court jusqu'à la parenthèse fermante non échappée et non jusqu'au premier
// blanc : serializeMarkdownImage n'échappe que `\`, `(` et `)` dans l'adresse,
// qui peut donc contenir espaces, guillemets ou sauts de ligne (SVG collé).
const DATA_IMAGE =
  /!\[((?:\\.|[^\\\]])*)\]\(\s*(?:<data:(?:\\.|[^\\>\n])*>|data:(?:\\.|[^()\\])*?)(?:\s+(?:"(?:\\.|[^\\"])*"|'(?:\\.|[^\\'])*'))?\s*\)/gi;

/**
 * Markdown sans le contenu des images `data:` (image collée sans pièce
 * jointe) : chacune n'y laisse que son texte alternatif. Ce contenu en base64
 * ne part jamais vers le modèle du chat (issue 800).
 */
export function withoutDataImages(markdown: string): string {
  return markdown.replace(DATA_IMAGE, (_token, rawAlt: string) => rawAlt);
}

/**
 * Markdown d'une note (synthèse ou mémo) pour le contexte du chat
 * (issue 800) : une image jointe y est désignée par `attachment://<nom du
 * fichier>`, que le modèle recopie pour la garder ; une image `data:` n'y
 * laisse que son texte alternatif. `fallback` (le Markdown de l'instantané)
 * sert quand le corps est illisible.
 */
export function noteMarkdownForChat(
  body: string | null | undefined,
  format: string | null | undefined,
  fallback: string | null | undefined,
): string {
  return withoutDataImages(
    summaryBodyToMarkdown(body ?? "", format ?? "") || (fallback ?? ""),
  );
}
