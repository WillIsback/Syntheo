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
  MARKDOWN_IMAGE,
  markdownSegments,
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
// - seules les images déjà dans la note sont connues : une correction ne fait
//   entrer aucune image, même une pièce jointe de la session.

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
// Toute la plage réservée : un texte qui en contient désactive le masquage.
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
        : segment.text.replace(
            MARKDOWN_IMAGE,
            (token: string, ...groups: unknown[]) => {
              const { rawAlt } = imageMatch(
                groups.slice(0, 4) as Array<string | undefined>,
              );
              // Tout ce qui suit « ![alt] » : parenthèses, adresse, titre.
              addresses.push(token.slice(rawAlt.length + 3));
              return `![${rawAlt}]${OPEN}${encodeIndex(addresses.length - 1)}${CLOSE}`;
            },
          ),
    )
    .join("");
  return { text, addresses };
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
        md2json(replaced.text, { stripRemoteImages: true }),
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
  // Un texte qui contient lui-même un repère de masquage : pas de masquage,
  // plutôt qu'une adresse d'image recopiée à sa place.
  const forged = [oldText, newText].some((value) => RESERVED.test(value));
  const masked = forged
    ? { text: explicit, addresses: [] }
    : maskImageAddresses(explicit);
  const replaced = replace(masked.text, oldText, newText);
  if (replaced.count === 0) return null;
  const restored = replaced.text.replace(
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
