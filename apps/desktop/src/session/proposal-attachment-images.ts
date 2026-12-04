import {
  attachmentIdFromImageSrc,
  attachmentImageSrc,
  DEFAULT_EDITOR_WIDTH,
  type JSONContent,
  md2json,
} from "@syntheo/editor/markdown";

import {
  type BodyImage,
  bodyImageId,
  bodyImages,
} from "~/session/attachment-ids";
import { reduceHtmlRegionImages } from "~/session/proposal-markdown-html";
import {
  altAsText,
  definedLabels,
  imageMatch,
  markdownImages,
  markdownSegments,
  reduceRawHtmlImages,
  reduceReferenceImages,
  replaceMarkdownImages,
  unescapeMarkdown,
} from "~/session/proposal-markdown-scan";
import { withSummaryAttachmentImages } from "~/session/summary-markdown";

// Images jointes du Markdown d'une proposition (issue 800). Le Markdown
// proposé par le chat, le CLI ou le MCP désigne une image de trois façons :
// `attachment://<id>` (identifiant écrit par Syntheo et recopié), `![alt](
// "char-editor-width=N")` (json2md sans identifiant, contexte du chat) ou
// `![alt]()` / `![alt](<>)` (sérialisation Rust). À la différence de
// `withSummaryAttachmentImages` (summary-markdown.ts), qui réécrit toute image
// rapprochée et sert au côté actuel de la relecture, un identifiant explicite
// connu prime ici : il n'est jamais réécrit et sort sa pièce jointe des
// candidates du rapprochement par ordre et texte alternatif.

const WIDTH_TITLE = /^char-editor-width=\d{1,3}(?:\||$)/;

// Adresse d'une destination Markdown, chevrons et échappements retirés.
function destinationSrc(destination: string | undefined): string {
  if (!destination) return "";
  return unescapeMarkdown(
    destination.startsWith("<") ? destination.slice(1, -1) : destination,
  );
}

function destinationAttachmentId(destination: string | undefined) {
  return destination
    ? attachmentIdFromImageSrc(destinationSrc(destination))
    : null;
}

// Titre de l'image avec la largeur de la note quand le Markdown n'en porte
// pas (sérialisation Rust : ni titre ni largeur). Sans largeur connue, le
// titre est laissé tel quel et le parseur pose la largeur par défaut.
function titleWithWidth(title: string, width: number | null): string {
  if (width === null) return title;
  const trimmed = title.trim();
  const inner = trimmed ? unescapeMarkdown(trimmed.slice(1, -1)) : "";
  if (WIDTH_TITLE.test(inner)) return title;
  const metadata = inner
    ? `char-editor-width=${width}|${inner}`
    : `char-editor-width=${width}`;
  return ` "${metadata.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Largeur portée par le titre (`"char-editor-width=60"`), sinon `null`.
function titleWidth(title: string): number | null {
  const trimmed = title.trim();
  if (!trimmed) return null;
  const inner = unescapeMarkdown(trimmed.slice(1, -1));
  return WIDTH_TITLE.test(inner)
    ? Number(/^char-editor-width=(\d{1,3})/.exec(inner)?.[1])
    : null;
}

export type ProposalImageOptions = {
  /** Identifiants connus de la session (`loadKnownAttachmentIds`). */
  knownIds?: ReadonlySet<string>;
  /**
   * Reprendre la largeur d'une image de la note quand le Markdown n'en porte
   * pas. À l'application seulement : dans la relecture, le titre ajouté
   * ferait apparaître la ligne de l'image comme modifiée.
   */
  restoreWidths?: boolean;
  /**
   * Réduire à son texte alternatif toute image que `md2json` ne garderait pas
   * (identifiant inconnu, adresse distante, `file:`, `data:` hors image), une
   * image `data:` absente de la note, une balise `<img>`, une image en
   * référence et une image écrite dans un commentaire ou un bloc HTML. À l'application et dans la relecture du Markdown final
   * seulement.
   */
  reduceUnmatched?: boolean;
  /**
   * Ne rapprocher que les images sans adresse ou désignées par
   * `attachment://`. Correction de synthèse seulement : le Markdown y vient de
   * json2md, qui écrit une image jointe sans adresse ; une image qui porte une
   * autre adresse (distante collée) n'est pas une image jointe et ne doit pas
   * prendre la place d'une image jointe de même texte alternatif. Une image
   * dont l'adresse est celle d'une image de la note sans identifiant (même
   * `attachment://<id>`) n'est ni rapprochée ni tenue pour explicite.
   */
  addresslessOnly?: boolean;
};

// Adresse `data:` qu'markdown-it accepte et que `stripRemoteImages` garde
// comme image générée (même règle que `isGeneratedImageSrc`, restreinte aux
// formats que markdown-it laisse passer). Lue aussi par la garde d'une
// correction de synthèse (session-correction-guard.ts).
export const DATA_IMAGE = /^data:image\/(?:gif|png|jpeg|webp);/i;

// Identifiant que `md2json` refuse même s'il est connu : il pourrait sortir
// du dossier des pièces jointes.
function isSafeAttachmentId(id: string): boolean {
  return !/[/\\\0]/.test(id) && id !== "." && id !== "..";
}

/**
 * Markdown proposé dont les images jointes sont désignées par
 * `attachment://<id>` : identifiant explicite connu gardé tel quel, autres
 * images rapprochées dans l'ordre et par texte alternatif des images de la
 * note qui restent. Une image sans correspondance garde son adresse, que
 * `md2json` réduit ensuite à son texte alternatif. Une image de la note que la
 * proposition omet n'est pas rajoutée : la proposition remplace la note.
 */
export function withProposalAttachmentImages(
  markdown: string,
  noteBody: string | null | undefined,
  options: ProposalImageOptions = {},
): string {
  if (!markdown) return markdown;
  const images = bodyImages(noteBody);
  const known = new Set(options.knownIds);
  for (const image of images) {
    const id = bodyImageId(image);
    if (id) known.add(id);
  }
  if (known.size === 0 && !options.reduceUnmatched) return markdown;

  // Images d'un commentaire ou d'un bloc HTML : la relecture ne les montre
  // pas comme des images, l'application ne les écrit pas.
  const segments = markdownSegments(
    options.reduceUnmatched ? reduceHtmlRegionImages(markdown) : markdown,
  );
  const bodySources = new Set(images.flatMap((image) => image.src ?? []));
  // Avec `addresslessOnly`, adresses des images de la note sans identifiant
  // (`attachment://<id>` collée en HTML hors Syntheo, par exemple) : une image
  // proposée de même adresse est ce nœud sans identifiant. Elle n'est ni
  // rapprochée d'une image jointe ni tenue pour explicite (issue 800).
  const idlessSources = new Set(
    options.addresslessOnly
      ? images.flatMap((image) =>
          bodyImageId(image) === null && image.src ? [image.src] : [],
        )
      : [],
  );
  // Formes que le rapprochement ne lit pas (balise HTML, référence) : réduites
  // à leur texte alternatif dans le Markdown final, que la relecture affiche.
  if (options.reduceUnmatched) {
    const labels = definedLabels(segments);
    for (const segment of segments) {
      if (segment.code) continue;
      segment.text = reduceReferenceImages(
        reduceRawHtmlImages(segment.text),
        labels,
      );
    }
  }
  const explicit = new Set<string>();
  // Images proposées restant à traiter, par texte alternatif : le repli par
  // ordre (image du chat légendée) ne prend jamais une image de la note
  // qu'une image suivante de la proposition peut encore désigner par son
  // texte alternatif.
  const pendingAlts = new Map<string, number>();
  for (const segment of segments) {
    if (segment.code) continue;
    for (const match of markdownImages(segment.text)) {
      const id = destinationAttachmentId(match[2]);
      if (id && known.has(id) && !idlessSources.has(destinationSrc(match[2]))) {
        explicit.add(id);
      }
      const alt = unescapeMarkdown(match[1] ?? "");
      pendingAlts.set(alt, (pendingAlts.get(alt) ?? 0) + 1);
    }
  }
  // Une image de la note sans identifiant (`data:`) n'est pas candidate : le
  // rapprochement ne sait que poser un identifiant, elle prendrait sinon la
  // place d'une image jointe libre (issue 800).
  const candidates = images.filter((image) => {
    const id = bodyImageId(image);
    return id !== null && !explicit.has(id);
  });
  const widthOf = (image: BodyImage | undefined) =>
    options.restoreWidths ? (image?.editorWidth ?? null) : null;

  // Rapprochement par ordre et texte alternatif d'abord ; sans résultat, la
  // première candidate inutilisée de même texte alternatif, où qu'elle soit
  // (proposition qui ne fait que réordonner les images). Quand plusieurs
  // candidates inutilisées ont ce texte alternatif et que le titre porte une
  // largeur, celle de cette largeur est prise si elle est seule à l'avoir
  // (le chat qui retire la première de deux images sans texte alternatif
  // renvoie la seconde avec sa largeur). Une image de la note n'est jamais
  // attribuée deux fois. Image du chat (sans adresse) dont le texte
  // alternatif ne correspond à aucune image de la note, `data:` comprises
  // (l'utilisateur a demandé de légender les images) : repli sur l'ordre
  // parmi les candidates libres qu'aucune image proposée restante ne désigne
  // par son texte alternatif. Un texte alternatif porté par une image de la
  // note déjà prise ne se replie pas : ce serait rendre une image que la
  // proposition retire.
  const noteAlts = new Set(images.map((image) => image.alt));
  const used = new Set<number>();
  let next = 0;
  const fallbackCandidate = () => {
    const free = (image: BodyImage, position: number) =>
      !used.has(position) && !pendingAlts.get(image.alt ?? "");
    const inOrder = candidates.findIndex(
      (image, position) => position >= next && free(image, position),
    );
    const index = inOrder >= 0 ? inOrder : candidates.findIndex(free);
    if (index >= 0) next = Math.max(next, index + 1);
    return index;
  };
  const matchCandidate = (alt: string, width: number | null) => {
    const unused = (image: BodyImage, position: number) =>
      !used.has(position) && image.alt === alt;
    if (width !== null) {
      // Une image de la note sans largeur est à la largeur par défaut, que
      // json2md écrit dans son titre : sans quoi une image voisine de même
      // texte alternatif à cette largeur passait pour seule à l'avoir.
      const sameWidth = candidates.flatMap((image, position) =>
        unused(image, position) &&
        (image.editorWidth ?? DEFAULT_EDITOR_WIDTH) === width
          ? [position]
          : [],
      );
      const sameAlt = candidates.filter(unused).length;
      if (sameWidth.length === 1 && sameAlt > 1) {
        next = Math.max(next, sameWidth[0] + 1);
        return sameWidth[0];
      }
    }
    const inOrder = candidates.findIndex(
      (image, position) => position >= next && unused(image, position),
    );
    if (inOrder >= 0) {
      next = inOrder + 1;
      return inOrder;
    }
    return candidates.findIndex(unused);
  };

  const rewrite = (token: string, ...groups: Array<string | undefined>) => {
    const { rawAlt, destination, title } = imageMatch(groups);
    const alt = unescapeMarkdown(rawAlt);
    pendingAlts.set(alt, (pendingAlts.get(alt) ?? 1) - 1);
    // Une image `data:` n'est gardée que si la note porte déjà la même
    // adresse : la relecture n'affiche pas une image `data:` (Streamdown en
    // refuse l'adresse), l'application n'en écrit donc pas de nouvelle.
    const src = destinationSrc(destination);
    const unmatched = () => {
      if (!options.reduceUnmatched) return token;
      return DATA_IMAGE.test(src) && bodySources.has(src)
        ? token
        : altAsText(rawAlt);
    };
    if (idlessSources.has(src)) return unmatched();
    const id = destinationAttachmentId(destination);
    if (id && known.has(id)) {
      if (!isSafeAttachmentId(id)) return unmatched();
      const width = widthOf(images.find((image) => bodyImageId(image) === id));
      return width === null
        ? token
        : `![${rawAlt}](${destination}${titleWithWidth(title, width)})`;
    }
    // Une image `data:` proposée garde son adresse : jamais rapprochée d'une
    // image jointe de la note.
    if (DATA_IMAGE.test(src)) return unmatched();
    if (options.addresslessOnly && src !== "" && !id) return unmatched();
    const chatForm = src === "";
    let index = matchCandidate(alt, titleWidth(title));
    if (index < 0 && chatForm && !noteAlts.has(alt)) {
      index = fallbackCandidate();
    }
    if (index < 0) return unmatched();
    used.add(index);
    const image = candidates[index];
    const imageId = bodyImageId(image);
    if (!imageId || !isSafeAttachmentId(imageId)) return unmatched();
    return `![${rawAlt}](${attachmentImageSrc(imageId)}${titleWithWidth(
      title,
      widthOf(image),
    )})`;
  };
  return segments
    .map((segment) =>
      segment.code
        ? segment.text
        : replaceMarkdownImages(segment.text, (match) =>
            rewrite(match[0], ...match.slice(1, 5)),
          ),
    )
    .join("");
}

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
};

/**
 * Après `md2json` : une image que la note désignait par un identifiant
 * partagé (`sharedAttachmentId`) le redevient, au lieu de passer pour une
 * pièce jointe de la session.
 */
export function restoreSharedAttachmentImages<T>(
  doc: T,
  noteBody: string | null | undefined,
): T {
  const shared = new Map<string, string | null>();
  const plain = new Set<string>();
  for (const image of bodyImages(noteBody)) {
    if (image.sharedAttachmentId) {
      shared.set(image.sharedAttachmentId, image.attachmentId);
    } else if (image.attachmentId) {
      plain.add(image.attachmentId);
    }
  }
  if (shared.size === 0) return doc;

  const visit = (value: unknown): unknown => {
    if (!value || typeof value !== "object") return value;
    const node = value as JsonNode;
    const id = node.type === "image" ? node.attrs?.attachmentId : null;
    const restored =
      typeof id === "string" && shared.has(id) && !plain.has(id)
        ? {
            attrs: {
              ...node.attrs,
              sharedAttachmentId: id,
              attachmentId: shared.get(id) ?? null,
            },
          }
        : {};
    return {
      ...node,
      ...restored,
      ...(Array.isArray(node.content)
        ? { content: node.content.map(visit) }
        : {}),
    };
  };
  return visit(doc) as T;
}

/**
 * Ce que l'application d'une proposition lit de la note (issue 800) : le
 * corps actuel du document visé et les identifiants connus de la session
 * (`knownAttachmentIds`). La relecture charge le même contexte, par le même
 * chemin, pour montrer ce qui sera enregistré.
 */
export type ProposalImageContext = {
  body: string | null;
  knownIds: ReadonlySet<string>;
};

/**
 * Markdown final d'une proposition : celui que la relecture affiche côté
 * proposé et celui que l'application donne à `md2json`. Un seul appel pour
 * les deux, sans quoi l'utilisateur validerait un diff qui n'est pas ce qui
 * est enregistré.
 */
export function proposalMarkdownToApply(
  proposed: string,
  context: ProposalImageContext,
): string {
  return withProposalAttachmentImages(proposed, context.body, {
    knownIds: context.knownIds,
    restoreWidths: true,
    reduceUnmatched: true,
  });
}

/**
 * Côté actuel de la relecture : le texte enregistré par le CLI ou le MCP
 * n'écrit ni l'identifiant ni la largeur d'une image jointe ; ils sont repris
 * de la note (issue 697), avec la largeur, pour qu'une image inchangée ne
 * paraisse pas modifiée face au côté proposé.
 */
export function currentMarkdownForReview(
  current: string,
  context: ProposalImageContext,
): string {
  return withProposalAttachmentImages(
    withSummaryAttachmentImages(current, context.body),
    context.body,
    { knownIds: context.knownIds, restoreWidths: true },
  );
}

/**
 * Document ProseMirror écrit par l'application, depuis le Markdown final.
 * Une image `data:` n'y entre que si la note porte déjà la même adresse
 * (issue 800). La règle est posée sur le document lu par md2json, pas
 * seulement sur le Markdown : elle couvre aussi les formes que le motif
 * d'image du rapprochement ne lit pas (crochets sur deux niveaux, titre entre
 * parenthèses, parenthèses dans l'adresse, texte alternatif ou titre sur deux
 * lignes, bloc délimité que le découpage croit ouvert). Le texte alternatif
 * reste à sa place dans la phrase. Pendant d'affichage : la relecture
 * (Streamdown, `summaryRehypePlugins`) refuse toute adresse `data:` et
 * n'affiche que ce texte alternatif ; affiché et écrit restent donc
 * identiques.
 */
export function proposalDocument(
  markdown: string,
  context: ProposalImageContext,
): JSONContent {
  return restoreSharedAttachmentImages(
    md2json(markdown, {
      stripRemoteImages: true,
      attachmentIds: context.knownIds,
      dataImageSrcs: bodyDataImageSources(context.body),
    }),
    context.body,
  );
}

// Adresses `data:image` des images de la note.
function bodyDataImageSources(body: string | null): Set<string> {
  return new Set(
    bodyImages(body).flatMap((image) =>
      image.src && DATA_IMAGE.test(image.src) ? [image.src] : [],
    ),
  );
}
