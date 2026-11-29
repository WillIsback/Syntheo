import {
  hasNoteOnlyNode,
  type JSONContent,
  md2json,
} from "@syntheo/editor/markdown";

import { keepsNoteImages } from "~/chat/tools/session-correction-guard";
import { bodyImages, knownAttachmentIds } from "~/session/attachment-ids";
import {
  type ProposalImageContext,
  proposalDocument,
  withProposalAttachmentImages,
} from "~/session/proposal-attachment-images";
import {
  imageMatch,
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
// - une note ou un texte qui contient un caractère des repères est refusé,
//   plutôt qu'une adresse ou un base64 écrits dans son texte ;
// - une garde finale unique (session-correction-guard.ts) compare le
//   document écrit à la note : mêmes images, dans le même ordre, et aucune
//   adresse d'image entrée dans le texte ou le code. Une image sans
//   identifiant ni adresse `data:` admise (image distante collée) est réduite
//   à son texte alternatif, comme avant, sans bloquer la correction ; elle
//   n'est jamais rapprochée d'une image jointe. Une correction qui casse
//   la syntaxe d'une image (crochet, saut de ligne, bloc de code, indentation,
//   « ! » retiré, commentaire HTML) ou qui en copie une est refusée là, quelle
//   que soit la forme que le découpage du Markdown ne voit pas.

type Replace = (
  value: string,
  oldText: string,
  newText: string,
) => { text: string; count: number };

export type CorrectedSummary = { content: string; count: number };

/**
 * Corps corrigé, `"not_found"` si le texte n'y figure pas, `"refused"` si la
 * correction perdrait, déplacerait ou copierait une image, ou écrirait une
 * adresse d'image dans le texte, `"unsupported"` si la note elle-même empêche
 * toute correction (pastille d'application ou lien de note, issue 839 ;
 * commentaire HTML ouvert avant une image, caractère des
 * repères) : rien n'est écrit dans les trois derniers cas.
 */
export type SummaryCorrection =
  | CorrectedSummary
  | "not_found"
  | "refused"
  | "unsupported";

// Repères de masquage, en zone d'usage privé : absents d'une note réelle.
// Le rang de l'image est écrit en chiffres d'usage privé (U+E010 à U+E019),
// jamais en chiffres ASCII : corriger « 0 » ou « 1 » ne doit pas toucher un
// repère (issue 800).
const OPEN = "\uE000";
const CLOSE = "\uE001";
const DIGIT_BASE = 0xe010;
const MASK = /\uE000([\uE010-\uE019]+)\uE001/gu;
// Caractères des repères, et eux seuls : une note ou un texte qui en contient
// est refusé. Un autre caractère d'usage privé (glyphe Powerline U+E0A0, par
// exemple) ne forme jamais un repère et reste corrigeable.
const RESERVED = /[\uE000\uE001\uE010-\uE019]/u;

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

// Markdown final d'une correction : celui de `proposalMarkdownToApply`, mais
// une image qui porte une adresse autre que `attachment://` (distante collée)
// n'est jamais rapprochée d'une image jointe. Sinon, à texte alternatif égal
// (vide le plus souvent), elle prenait l'identifiant et la largeur de l'image
// jointe, qui remontait au-dessus du texte qui la précède sans que la garde,
// qui ne compare que les images gardées, le voie (issue 800).
function correctionMarkdownToApply(
  markdown: string,
  context: ProposalImageContext,
): string {
  return withProposalAttachmentImages(markdown, context.body, {
    knownIds: context.knownIds,
    restoreWidths: true,
    reduceUnmatched: true,
    addresslessOnly: true,
  });
}

// Corps ProseMirror qui porte un nœud absent du schéma Markdown. Un corps
// illisible ou au format Markdown hérité n'en porte pas : chemin inchangé.
function carriesNoteOnlyNode(content: string): boolean {
  try {
    const doc: unknown = JSON.parse(content);
    return (
      typeof doc === "object" &&
      doc !== null &&
      hasNoteOnlyNode(doc as JSONContent)
    );
  } catch {
    return false;
  }
}

/**
 * Corps corrigé d'une synthèse (voir `SummaryCorrection`). Une note sans
 * image dans son corps ProseMirror (y compris une synthèse au format Markdown
 * hérité) garde le chemin d'avant : md2json avec le filtre des images
 * générées. Une image `data:` déjà écrite dans le Markdown hérité y reste ;
 * une image `data:` apportée par la correction n'entre pas.
 */
export function correctSummaryBody(
  note: { markdown: string; content: string },
  oldText: string,
  newText: string,
  replace: Replace,
): SummaryCorrection {
  // Pastille d'application ou lien de note (issue 839) : json2md les rend en
  // texte, et le corps réécrit depuis ce Markdown les perdrait sans que la
  // garde des images le voie. Rien n'est écrit ; si le texte y figure, la note
  // elle-même empêche la correction (« unsupported »), pour que le modèle ne
  // relise pas la note et ne réessaie pas à l'identique.
  if (carriesNoteOnlyNode(note.content)) {
    return replace(note.markdown, oldText, newText).count === 0
      ? "not_found"
      : "unsupported";
  }
  if (bodyImages(note.content).length === 0) {
    const replaced = replace(note.markdown, oldText, newText);
    if (replaced.count === 0) return "not_found";
    const before = md2json(note.markdown, { stripRemoteImages: true });
    const after = md2json(replaced.text, {
      stripRemoteImages: true,
      // Seules les adresses `data:` déjà dans la note sont admises.
      dataImageSrcs: new Set(
        bodyImages(JSON.stringify(before)).flatMap((image) => image.src ?? []),
      ),
    });
    if (!keepsNoteImages(before, after)) return "refused";
    return { content: JSON.stringify(after), count: replaced.count };
  }

  const context: ProposalImageContext = {
    body: note.content,
    knownIds: knownAttachmentIds(note.content, []),
  };
  const explicit = withProposalAttachmentImages(note.markdown, note.content, {
    knownIds: context.knownIds,
    addresslessOnly: true,
  });
  // Un repère de masquage déjà présent (note, ancien ou nouveau texte) serait
  // remplacé par une adresse d'image au rétablissement : refus (issue 800).
  if ([explicit, oldText, newText].some((value) => RESERVED.test(value))) {
    if (replace(note.markdown, oldText, newText).count === 0) {
      return "not_found";
    }
    return RESERVED.test(explicit) ? "unsupported" : "refused";
  }
  const masked = maskImageAddresses(explicit);
  const replaced = replace(masked.text, oldText, newText);
  if (replaced.count === 0) return "not_found";
  const restored = withoutNewImages(replaced.text).replace(
    MASK,
    (token, index: string) => masked.addresses[decodeIndex(index)] ?? token,
  );
  const doc = proposalDocument(
    correctionMarkdownToApply(restored, context),
    context,
  );
  const noteDoc: unknown = JSON.parse(note.content);
  if (!keepsNoteImages(noteDoc, doc)) {
    // Le refus vient de la note si elle ne passe pas la garde sans correction
    // (commentaire HTML ouvert avant une image, par exemple). Ce second
    // passage ne sert qu'à choisir le message : il n'accepte jamais une
    // correction (issue 800).
    const unchanged = proposalDocument(
      correctionMarkdownToApply(explicit, context),
      context,
    );
    return keepsNoteImages(noteDoc, unchanged) ? "refused" : "unsupported";
  }
  return { content: JSON.stringify(doc), count: replaced.count };
}
