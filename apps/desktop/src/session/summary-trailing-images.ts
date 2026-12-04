// Images de la note que la synthèse ne replace pas (issue 804) : ajoutées à
// la fin de la synthèse, à la racine, désignées par l'identifiant de leur
// pièce jointe (le nom du fichier), jamais par une adresse.
//
// Sont concernées, dans l'ordre reçu (ordre d'apparition dans la note) :
// - une image envoyée au modèle dont le repère « [Image N] » manque, reste au
//   milieu d'une phrase (le texte reste tel quel) ou est dans du code ;
// - une image de la note écartée par le plafond ou le budget de la requête ;
// - les images de la note quand le modèle ne lit pas les images.
//
// Quand la synthèse finit par la ligne d'étiquettes posée par le code, les
// images passent avant elle : la ligne reste la dernière, comme le suppose
// `strip_trailing_tag_lines` (crates/summary).
//
// Jamais ajoutée : une image sans pièce jointe (identifiant vide ou absent),
// une image déjà présente dans la synthèse (même identifiant, à toute
// profondeur). Une synthèse vide ne reçoit rien. Idempotent : une seconde
// passe ne trouve plus rien à ajouter (rejouable par `retryDatabaseLock`).
//
// L'appelant ne passe que des identifiants connus de la session : le filtre
// des images générées (`stripRemoteImages`) n'est pas concerné, le document
// reçu l'a déjà subi.

import type { JSONContent } from "@syntheo/editor/markdown";

/** Identifiants des images déjà présentes dans le document. */
function collectImageIds(node: JSONContent, ids: Set<string>): void {
  const attachmentId = node.attrs?.attachmentId;
  if (node.type === "image" && typeof attachmentId === "string") {
    ids.add(attachmentId);
  }
  for (const child of node.content ?? []) collectImageIds(child, ids);
}

/**
 * Vide : aucun bloc, ou seulement des paragraphes sans contenu. Un titre
 * seul n'est pas vide : la synthèse réduite au titre que pose
 * `compose_generated_summary` (le modèle n'a rien écrit d'autre qui reste)
 * reçoit les images de la note, qui n'en perd ainsi aucune. Le titre posé
 * par la composition ne se distingue pas d'un titre écrit par le modèle.
 */
function isEmptySummary(doc: JSONContent): boolean {
  return (doc.content ?? []).every(
    (node) => node.type === "paragraph" && !node.content?.length,
  );
}

/**
 * Vrai quand le dernier bloc est exactement la ligne d'étiquettes que
 * `compose_generated_summary` pose en dernier avec `tagNames` (« #a #b »,
 * dans cet ordre). Un paragraphe de hashtags différent n'est pas pris pour
 * elle.
 */
function endsWithTagLine(
  content: JSONContent[],
  tagNames: ReadonlyArray<string>,
): boolean {
  const last = content[content.length - 1];
  if (tagNames.length === 0 || last?.type !== "paragraph") return false;
  const text = (last.content ?? []).map((node) => node.text ?? "").join("");
  return text === tagNames.map((name) => `#${name}`).join(" ");
}

/**
 * Ajoute à la fin du corps de synthèse les images de `attachmentIds` qu'il
 * ne contient pas encore, une seule fois chacune, dans l'ordre reçu, avant
 * la ligne d'étiquettes finale quand elle est là (`tagNames`, les noms
 * passés à `compose_generated_summary`). Renvoie le même objet quand il n'y
 * a rien à ajouter.
 */
export function appendTrailingImages(
  doc: JSONContent,
  attachmentIds: ReadonlyArray<string | null | undefined>,
  tagNames: ReadonlyArray<string> = [],
): JSONContent {
  if (!doc.content || isEmptySummary(doc)) return doc;

  const present = new Set<string>();
  collectImageIds(doc, present);
  const trailing: JSONContent[] = [];
  for (const id of attachmentIds) {
    if (typeof id !== "string" || id.length === 0 || present.has(id)) continue;
    present.add(id);
    // Mêmes attributs que l'image posée à la place d'un repère.
    trailing.push({ type: "image", attrs: { attachmentId: id } });
  }

  if (trailing.length === 0) return doc;
  if (endsWithTagLine(doc.content, tagNames)) {
    const body = doc.content.slice(0, -1);
    return {
      ...doc,
      content: [...body, ...trailing, ...doc.content.slice(-1)],
    };
  }
  return { ...doc, content: [...doc.content, ...trailing] };
}
