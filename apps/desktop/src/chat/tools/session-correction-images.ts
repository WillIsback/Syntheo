import { md2json } from "@syntheo/editor/markdown";

import { bodyImages, knownAttachmentIds } from "~/session/attachment-ids";
import {
  type ProposalImageContext,
  proposalDocument,
  proposalMarkdownToApply,
  withProposalAttachmentImages,
} from "~/session/proposal-attachment-images";
import {
  imageMatch,
  markdownImages,
  markdownSegments,
  replaceMarkdownImages,
} from "~/session/proposal-markdown-scan";

// Correction de mot dans une synthèse (issue 800). La synthèse est lue en
// Markdown (json2md n'écrit pas l'identifiant d'une image jointe), corrigée,
// puis réécrite. Sans précaution, md2json réduisait toute image jointe à son
// texte alternatif. Ici :
// - les images de la note sont d'abord désignées par `attachment://<id>`
//   (rapprochement de la sous-branche 3), pour qu'une correction de leur texte
//   alternatif ne les perde pas ;
// - l'adresse et le titre (largeur) de chaque image sont masqués pendant le
//   remplacement : un mot présent dans un nom de fichier, une largeur ou une
//   adresse `data:` n'est ni compté ni modifié ;
// - une correction ne fait entrer aucune image : ni pièce jointe de la session,
//   ni nouvelle image `data:`, ni copie d'une image déjà dans la note ;
// - une note ou un texte qui contient la plage réservée aux repères est
//   refusé, plutôt qu'une adresse ou un base64 écrits dans son texte ;
// - une correction qui casse la syntaxe d'une image de la note (crochet, saut
//   de ligne, bloc de code, « ! » retiré) est refusée pour la même raison.

type Replace = (
  value: string,
  oldText: string,
  newText: string,
) => { text: string; count: number };

export type CorrectedSummary = { content: string; count: number };

// Repères de masquage, en zone d'usage privé : absents d'une note réelle.
// Le rang de l'image est écrit en chiffres d'usage privé (U+E010 à U+E019),
// jamais en chiffres ASCII : corriger « 0 » ou « 1 » ne doit pas toucher un
// repère (issue 800).
const OPEN = "\uE000";
const CLOSE = "\uE001";
const DIGIT_BASE = 0xe010;
const MASK = /\uE000([\uE010-\uE019]+)\uE001/gu;
const WHOLE_MASK = /^\uE000([\uE010-\uE019]+)\uE001$/u;
// Toute la plage réservée : une note ou un texte qui en contient est refusé.
const RESERVED = /[\uE000-\uE0FF]/u;

function encodeIndex(index: number): string {
  return [...String(index)]
    .map((digit) => String.fromCharCode(DIGIT_BASE + Number(digit)))
    .join("");
}

function decodeIndex(encoded: string): number {
  return Number(
    [...encoded]
      .map((char) => String((char.codePointAt(0) ?? DIGIT_BASE) - DIGIT_BASE))
      .join(""),
  );
}

function maskImageAddresses(markdown: string): {
  text: string;
  addresses: string[];
} {
  const addresses: string[] = [];
  const text = markdownSegments(markdown)
    .map((segment) =>
      segment.code
        ? segment.text
        : replaceMarkdownImages(segment.text, (match) => {
            const token = match[0];
            const { rawAlt } = imageMatch(match.slice(1));
            // Tout ce qui suit « ![alt] » : parenthèses, adresse, titre.
            addresses.push(token.slice(rawAlt.length + 3));
            return `![${rawAlt}]${OPEN}${encodeIndex(addresses.length - 1)}${CLOSE}`;
          }),
    )
    .join("");
  return { text, addresses };
}

// Avant le rétablissement, les images de la note sont masquées (« ![alt] »
// suivi d'un repère, sans parenthèses) : toute image encore lisible vient de
// la correction et laisse son texte alternatif, même si elle désigne une
// pièce jointe déjà dans la note.
function withoutNewImages(markdown: string): string {
  return markdownSegments(markdown)
    .map((segment) =>
      segment.code
        ? segment.text
        : replaceMarkdownImages(
            segment.text,
            (match) => imageMatch(match.slice(1)).rawAlt,
          ),
    )
    .join("");
}

// Après le remplacement, chaque repère doit encore être lu comme l'adresse
// d'une image hors code : le texte alternatif n'a ni crochet non apparié ni
// saut de ligne, le « ! » est là et non échappé, aucun code ne l'englobe.
// Sinon le rétablissement écrirait l'adresse (`attachment://<id>`, base64
// d'une image `data:`) dans le texte de la note (issue 800). Le repère est
// relu entre parenthèses, avec le motif d'image de md2json : il y tient lieu
// de destination.
function masksStillImages(text: string, count: number): boolean {
  if ((text.match(MASK) ?? []).length !== count) return false;
  const probe = text.replace(MASK, (token) => `(${token})`);
  const seen = new Set<number>();
  for (const segment of markdownSegments(probe)) {
    if (segment.code) continue;
    for (const match of markdownImages(segment.text)) {
      const { rawAlt, destination, title } = imageMatch(match.slice(1));
      const index = WHOLE_MASK.exec(destination ?? "")?.[1];
      if (index === undefined || title !== "" || RESERVED.test(rawAlt))
        continue;
      seen.add(decodeIndex(index));
    }
  }
  return seen.size === count;
}

/**
 * Corps corrigé d'une synthèse, ou `null` si le texte n'y figure pas. Une
 * note sans image garde le chemin d'avant (md2json avec le filtre des images
 * générées), à l'identique.
 */
export function correctSummaryBody(
  note: { markdown: string; content: string },
  oldText: string,
  newText: string,
  replace: Replace,
): CorrectedSummary | null {
  if (bodyImages(note.content).length === 0) {
    const replaced = replace(note.markdown, oldText, newText);
    if (replaced.count === 0) return null;
    return {
      content: JSON.stringify(
        md2json(replaced.text, {
          stripRemoteImages: true,
          // Aucune image `data:` admise : la note n'en porte pas.
          dataImageSrcs: new Set(),
        }),
      ),
      count: replaced.count,
    };
  }

  const context: ProposalImageContext = {
    body: note.content,
    knownIds: knownAttachmentIds(note.content, []),
  };
  const explicit = withProposalAttachmentImages(note.markdown, note.content, {
    knownIds: context.knownIds,
  });
  // Un repère de masquage déjà présent (note, ancien ou nouveau texte) serait
  // remplacé par une adresse d'image au rétablissement : refus (issue 800).
  if ([explicit, oldText, newText].some((value) => RESERVED.test(value))) {
    return null;
  }
  const masked = maskImageAddresses(explicit);
  const replaced = replace(masked.text, oldText, newText);
  if (replaced.count === 0) return null;
  if (!masksStillImages(replaced.text, masked.addresses.length)) return null;
  const restored = withoutNewImages(replaced.text).replace(
    MASK,
    (token, index: string) => masked.addresses[decodeIndex(index)] ?? token,
  );
  return {
    content: JSON.stringify(
      proposalDocument(proposalMarkdownToApply(restored, context), context),
    ),
    count: replaced.count,
  };
}
