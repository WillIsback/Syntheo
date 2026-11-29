import { bodyImageId, bodyImages } from "~/session/attachment-ids";

// Garde finale d'une correction de synthèse (issue 800). Elle juge le
// document écrit, pas le Markdown : quelle que soit la forme qui a trompé le
// découpage (bloc de code indenté, clôture indentée, liste devenue bloc de
// code, commentaire HTML ouvert, image dans un texte alternatif, titre entre
// parenthèses, crochets imbriqués), une image perdue, déplacée, copiée ou
// réduite à son adresse est vue ici.

// Adresses d'image qu'une correction ne doit jamais faire entrer dans le
// texte ou le code de la note.
const ADDRESS_PATTERNS = [/attachment:\/\//giu, /data:image\//giu];

type JsonNode = {
  type?: unknown;
  text?: unknown;
  marks?: unknown;
  content?: unknown;
};

// Image désignée par son identifiant (partagé et local), sinon par son
// adresse.
function imageKeys(doc: unknown): string[] {
  return bodyImages(JSON.stringify(doc)).map((image) =>
    bodyImageId(image) === null
      ? `src:${image.src ?? ""}`
      : `id:${image.sharedAttachmentId ?? ""}|${image.attachmentId ?? ""}`,
  );
}

// Nombre d'adresses de chaque forme dans les nœuds de texte, code compris,
// et dans les attributs de leurs marques (adresse d'un lien : une copie de
// l'adresse d'une image de la note n'y entre pas plus que dans le texte).
function addressCounts(doc: unknown): number[] {
  const counts = ADDRESS_PATTERNS.map(() => 0);
  const count = (text: string) => {
    ADDRESS_PATTERNS.forEach((pattern, index) => {
      counts[index] += text.match(pattern)?.length ?? 0;
    });
  };
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const node = value as JsonNode;
    if (node.type === "text" && typeof node.text === "string") {
      count(node.text);
      if (Array.isArray(node.marks)) {
        for (const mark of node.marks as Array<{ attrs?: unknown }>) {
          if (!mark?.attrs || typeof mark.attrs !== "object") continue;
          for (const attr of Object.values(mark.attrs)) {
            if (typeof attr === "string") count(attr);
          }
        }
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return counts;
}

/**
 * Vrai si le document corrigé porte exactement les images de la note
 * (identifiant ou adresse, dans l'ordre, avec leur nombre) et si aucune
 * adresse `attachment://` ou `data:image/` n'est entrée dans son texte, son
 * code ou l'adresse d'un lien. Sinon la correction est refusée et rien n'est écrit.
 */
export function keepsNoteImages(before: unknown, after: unknown): boolean {
  const expected = imageKeys(before);
  const actual = imageKeys(after);
  if (
    expected.length !== actual.length ||
    expected.some((key, index) => key !== actual[index])
  ) {
    return false;
  }
  const previous = addressCounts(before);
  return addressCounts(after).every((count, index) => count <= previous[index]);
}
