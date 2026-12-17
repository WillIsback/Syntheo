// Repères d'image de la synthèse (issue 804). Chaque image jointe à la
// requête est désignée dans la note envoyée au modèle par « [Image N] », N
// étant son rang parmi les images jointes, mémo d'avant réunion compris.
// Le modèle recopie le repère seul sur sa ligne là où l'image a sa place ;
// au retour, le repère redevient l'image, désignée par l'identifiant de sa
// pièce jointe (le nom du fichier), jamais par une adresse.
//
// Règles :
// - un paragraphe dont le texte entier, rogné, vaut le repère est remplacé
//   par `{ type: "image", attrs: { attachmentId } }` ;
// - un repère dans un conteneur (élément de liste, citation, cellule) en est
//   retiré, l'image est posée à la racine juste après le bloc de premier
//   niveau qui le contenait ; un élément de liste resté vide est retiré ;
// - un repère seul sans image à désigner (rang hors bornes, image sans pièce
//   jointe, « [Image] » sans numéro) est retiré ; au milieu d'une phrase, il
//   reste du texte. Exception (QA 0.10.0-19) : un « [Image] » unique désigne
//   l'image que la requête désignait seule ainsi (`soleUnnumbered`) ; sans
//   aucune image jointe, un repère unique, même numéroté (QA 0.10.0-20) ;
// - un ou plusieurs repères en fin de paragraphe, après le texte, sont lus
//   comme des repères seuls : retirés du texte, l'image posée après le bloc
//   de premier niveau (issue 974) ; ils comptent pour l'exception ci-dessus ;
// - un repère en tête de paragraphe suivi d'un séparateur (« : », « — »,
//   « – », « - ») et d'une description est lu de même : repère et
//   séparateur retirés, description gardée (QA 0.10.0-26, D-26b) ; sans
//   séparateur, il reste du texte (« [Image 1] montre… » est une phrase) ;
// - une image citée plusieurs fois n'apparaît qu'à sa première occurrence ;
//   `replaceImageMarkers` ne pose pas une image que le modèle ne cite pas :
//   `appendTrailingImages` (summary-trailing-images) l'ajoute ensuite à la
//   fin de la synthèse ;
// - jamais dans du code ; idempotent (rejouable par `retryDatabaseLock`).
//
// Le remplacement se fait sur le document APRÈS `md2json(…, {
// stripRemoteImages: true })` : le filtre des images générées ne connaît pas
// ces identifiants et reste tel quel, toute image écrite par le modèle
// disparaît avant que les repères ne soient lus.

import type { JSONContent } from "@syntheo/editor/markdown";

import { isCode, markerRank } from "./summary-image-fallback";

export { isolateImageMarkers } from "./summary-image-isolate";

type MarkerResolution = { attachmentId: string | null };

// Conteneurs de blocs dont un enfant peut être un paragraphe repère.
const LIST_ITEMS = new Set(["listItem", "taskItem"]);
const CELLS = new Set(["tableCell", "tableHeader"]);
const LEAF_BLOCKS = new Set(["paragraph", "heading", "codeBlock"]);
// Repère en fin de texte, lu depuis son crochet ouvrant : le dernier « [ »
// du texte, car le repère n'en contient pas d'autre. Lu depuis chaque blanc
// d'une longue suite, le motif prenait un temps quadratique.
const TRAILING_MARKER = /^\[\s*image(?:\s+(\d+))?\s*\]\s*$/i;

/** Repère en fin de texte : position des blancs qui le précèdent, et rang. */
function matchTrailingMarker(
  text: string,
): { index: number; rank: number | null } | undefined {
  const open = text.lastIndexOf("[");
  if (open < 0) return undefined;
  const match = TRAILING_MARKER.exec(text.slice(open));
  if (!match) return undefined;
  return {
    index: text.slice(0, open).trimEnd().length,
    rank: match[1] === undefined ? null : Number(match[1]),
  };
}

// Repère en tête de texte suivi d'un séparateur. Ancré au début : un seul
// point de départ, chaque retour arrière échoue au caractère suivant, temps
// linéaire (test de croissance de summary-image-markers.edge.test.ts).
const LEADING_MARKER = /^\[\s*image(?:\s+(\d+))?\s*\]\s*[:—–-]\s*/i;

/**
 * Retire du paragraphe le repère écrit en tête de son texte, suivi d'un
 * séparateur (QA 0.10.0-26, D-26b). `undefined` : pas de tel repère.
 */
function splitLeadingMarker(
  node: JSONContent,
): { node: JSONContent; rank: number | null } | undefined {
  if (node.type !== "paragraph" || !node.content?.length) return undefined;
  const first = node.content[0];
  if (first?.type !== "text" || typeof first.text !== "string") {
    return undefined;
  }
  if (isCode(first)) return undefined;
  const match = LEADING_MARKER.exec(first.text);
  if (!match) return undefined;
  const text = first.text.slice(match[0].length);
  const content = text
    ? [{ ...first, text }, ...node.content.slice(1)]
    : node.content.slice(1);
  return {
    node: { ...node, content },
    rank: match[1] === undefined ? null : Number(match[1]),
  };
}

/**
 * Repères d'un paragraphe écrits en tête (avec séparateur) ou en fin de
 * texte. `node` null : paragraphe vidé, à retirer.
 */
function splitEdgeMarkers(
  node: JSONContent,
): { node: JSONContent | null; ranks: Array<number | null> } | undefined {
  const leading = splitLeadingMarker(node);
  const rest = leading ? leading.node : node;
  const trailing = rest.content?.length
    ? splitTrailingMarkers(rest)
    : undefined;
  if (!leading) return trailing;
  const ranks = [leading.rank, ...(trailing?.ranks ?? [])];
  const kept = trailing?.node ?? rest;
  return { node: kept.content?.length ? kept : null, ranks };
}

/**
 * Retire du paragraphe les repères écrits à la fin de son texte (issue
 * 974). `undefined` : rien à retirer, ou paragraphe fait du seul repère
 * (lu par `markerRank`).
 */
function splitTrailingMarkers(
  node: JSONContent,
): { node: JSONContent; ranks: Array<number | null> } | undefined {
  if (node.type !== "paragraph" || !node.content?.length) return undefined;
  const content = [...node.content];
  const ranks: Array<number | null> = [];
  for (;;) {
    const last = content[content.length - 1];
    if (last?.type === "hardBreak" && ranks.length > 0) {
      content.pop();
      continue;
    }
    if (last?.type !== "text" || typeof last.text !== "string") break;
    if (isCode(last)) break;
    const match = matchTrailingMarker(last.text);
    if (!match) break;
    ranks.unshift(match.rank);
    const text = last.text.slice(0, match.index);
    if (text) content[content.length - 1] = { ...last, text };
    else content.pop();
  }
  if (ranks.length === 0 || content.length === 0) return undefined;
  return { node: { ...node, content }, ranks };
}

/**
 * Remplace les paragraphes repères d'un corps de synthèse par les images
 * jointes : `attachmentIds[N - 1]` est l'identifiant de la pièce jointe de
 * l'image N (null ou absent : image sans pièce jointe). Renvoie le même
 * objet quand le document ne contient aucun repère.
 */
export function replaceImageMarkers(
  doc: JSONContent,
  attachmentIds: ReadonlyArray<string | null | undefined>,
  /**
   * Image que la requête désignait seule par « [Image] », sans numéro (le
   * modèle ne lisait pas les images) : un « [Image] » unique dans la
   * réponse la désigne (QA 0.10.0-19, D4).
   */
  soleUnnumbered?: string | null,
): JSONContent {
  if (!doc.content) return doc;

  const unnumbered =
    soleUnnumbered && countMarkers(doc, true) === 1 ? soleUnnumbered : null;
  // QA 0.10.0-20 (D-C) : aucune image jointe, la consigne annonce pourtant
  // « [Image N] ». Un repère seul, numéroté ou non, désigne le croquis.
  const noneSent = !attachmentIds.some((id) => typeof id === "string" && id);
  const any =
    soleUnnumbered && noneSent && countMarkers(doc, false) === 1
      ? soleUnnumbered
      : null;
  const placed = new Set<string>();
  const resolve = (rank: number | null): MarkerResolution => {
    const id =
      any ??
      (rank === null ? unnumbered : rank >= 1 ? attachmentIds[rank - 1] : null);
    if (typeof id !== "string" || id.length === 0 || placed.has(id)) {
      return { attachmentId: null };
    }
    placed.add(id);
    return { attachmentId: id };
  };
  const imageNode = (attachmentId: string): JSONContent => ({
    type: "image",
    attrs: { attachmentId },
  });
  const resolveAll = (ranks: ReadonlyArray<number | null>) =>
    ranks.flatMap((rank) => {
      const { attachmentId } = resolve(rank);
      return attachmentId ? [imageNode(attachmentId)] : [];
    });

  // Retire les repères des enfants d'un conteneur ; les images trouvées
  // s'ajoutent à `lifted`, dans l'ordre du document. `null` : conteneur
  // devenu vide, à retirer.
  function clean(node: JSONContent, lifted: JSONContent[]): JSONContent | null {
    if (!node.content || LEAF_BLOCKS.has(node.type ?? "") || isCode(node)) {
      return node;
    }
    let changed = false;
    const content: JSONContent[] = [];
    for (const child of node.content) {
      const rank = markerRank(child);
      if (rank !== undefined) {
        const { attachmentId } = resolve(rank);
        if (attachmentId) lifted.push(imageNode(attachmentId));
        changed = true;
        continue;
      }
      const edge = splitEdgeMarkers(child);
      if (edge) {
        if (edge.node) content.push(edge.node);
        lifted.push(...resolveAll(edge.ranks));
        changed = true;
        continue;
      }
      const next = clean(child, lifted);
      if (next !== child) changed = true;
      if (next) content.push(next);
    }
    if (!changed) return node;

    if (CELLS.has(node.type ?? "")) {
      return {
        ...node,
        content: content.length > 0 ? content : [{ type: "paragraph" }],
      };
    }
    if (content.length === 0) return null;
    // Schéma « paragraph block* » d'un élément de liste.
    if (LIST_ITEMS.has(node.type ?? "") && content[0].type !== "paragraph") {
      content.unshift({ type: "paragraph" });
    }
    return { ...node, content };
  }

  let changed = false;
  const content: JSONContent[] = [];
  for (const node of doc.content) {
    const rank = markerRank(node);
    if (rank !== undefined) {
      const { attachmentId } = resolve(rank);
      if (attachmentId) content.push(imageNode(attachmentId));
      changed = true;
      continue;
    }
    const edge = splitEdgeMarkers(node);
    if (edge) {
      if (edge.node) content.push(edge.node);
      content.push(...resolveAll(edge.ranks));
      changed = true;
      continue;
    }
    const lifted: JSONContent[] = [];
    const next = clean(node, lifted);
    if (next !== node) changed = true;
    if (next) content.push(next);
    content.push(...lifted);
  }

  if (!changed) return doc;
  return {
    ...doc,
    content: content.length > 0 ? content : [{ type: "paragraph" }],
  };
}

/** Repères du document, hors code : sans numéro seulement, ou tous. */
function countMarkers(node: JSONContent, unnumberedOnly: boolean): number {
  const rank = markerRank(node);
  if (rank === null || (rank !== undefined && !unnumberedOnly)) return 1;
  const edge = splitEdgeMarkers(node);
  if (edge) {
    return edge.ranks.filter((r) => r === null || !unnumberedOnly).length;
  }
  if (!node.content || isCode(node)) return 0;
  return node.content.reduce(
    (sum, child) => sum + countMarkers(child, unnumberedOnly),
    0,
  );
}
