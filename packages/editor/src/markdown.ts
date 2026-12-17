import { Node as PMNode } from "prosemirror-model";

import { attachmentIdFromImageSrc } from "./attachment-image";
import { withoutNoteOnlyNodes } from "./markdown/note-only-nodes";
import { getParser } from "./markdown/parser";
import { markdownSchema } from "./markdown/schema";
import { getSerializer } from "./markdown/serializer";

export { markdownSchema } from "./markdown/schema";
export {
  ATTACHMENT_IMAGE_PREFIX,
  attachmentIdFromImageSrc,
  attachmentImageSrc,
} from "./attachment-image";
export { DEFAULT_EDITOR_WIDTH } from "./image-markdown";
export { hasNoteOnlyNode } from "./markdown/note-only-nodes";

// ---------------------------------------------------------------------------

// Image seule dans un paragraphe de premier niveau : elle devient un bloc de
// la racine. Ses marques (lien d'une image liée) sont retirées : `doc`
// n'accepte aucune marque sur ses enfants, et le document serait refusé par
// le schéma de la note (issue 800).
function liftBlockImages(doc: JSONContent): JSONContent {
  if (!doc.content) return doc;

  const out: JSONContent[] = [];
  for (const node of doc.content) {
    if (
      node.type === "paragraph" &&
      node.content &&
      node.content.length === 1 &&
      node.content[0].type === "image"
    ) {
      out.push(blockImage(node.content[0]));
    } else {
      out.push(node);
    }
  }
  return { ...doc, content: out };
}

// Le schéma Markdown fait de l'image un nœud en ligne : une image de bloc est
// remise dans un paragraphe avant la sérialisation, à tous les niveaux. Une
// image de bloc dans une citation était sinon collée au paragraphe suivant, et
// une cellule de tableau qui en contenait une vidait toute la sortie (issue
// 800).
function wrapBlockImages(doc: JSONContent): JSONContent {
  if (!doc.content) return doc;

  // Élément de liste ou de tâche dont le paragraphe de tête est vide et suivi
  // d'une image : l'image entre dans ce paragraphe. Sinon json2md écrit un
  // élément vide (« - [ ] » puis l'image après une ligne vide), que CommonMark
  // ferme : la case à cocher et l'image sortent de la liste à la relecture.
  const [first, second, ...rest] = doc.content;
  const children =
    PARAGRAPH_FIRST.has(doc.type ?? "") &&
    first?.type === "paragraph" &&
    !first.content?.length &&
    second?.type === "image"
      ? [{ ...first, content: [second] }, ...rest]
      : doc.content;

  const out: JSONContent[] = [];
  for (const node of children) {
    if (node.type === "image") {
      out.push({ type: "paragraph", content: [node] });
    } else if (node.content && !TEXTBLOCKS.has(node.type ?? "")) {
      out.push(wrapBlockImages(node));
    } else {
      out.push(node);
    }
  }
  return { ...doc, content: out };
}

// ---------------------------------------------------------------------------
// Image au fil du texte (issue 800)
// ---------------------------------------------------------------------------

// Le parseur lit `Voir ![a](x) ci-dessous`, `- Point ![a](x)` ou une image
// suivie d'une légende sans ligne vide comme une image en ligne dans un
// paragraphe ; la note en fait un bloc (groupe `block`, alors qu'un paragraphe
// vaut `inline*`). Après le filtre des images générées, chaque image restée
// dans un bloc de texte en sort et devient un bloc voisin dans le même
// conteneur : le paragraphe est coupé (texte avant, image, texte après), sans
// paragraphe vide laissé. Un titre garde son texte, l'image le suit. Un
// élément de liste commence par un paragraphe (`paragraph block*`) : une image
// sans texte devant elle y suit un paragraphe vide plutôt que de disparaître.
// Hors de ces conteneurs, l'image retombe sur son texte alternatif.

const TEXTBLOCKS = new Set(["paragraph", "heading"]);
const BLOCK_CONTAINERS = new Set([
  "doc",
  "blockquote",
  "listItem",
  "taskItem",
  "tableCell",
  "tableHeader",
]);
const PARAGRAPH_FIRST = new Set(["listItem", "taskItem"]);

function isInlineImage(node: JSONContent): boolean {
  return node.type === "image";
}

function altTextNode(node: JSONContent): JSONContent[] {
  const alt = textOf(node.attrs?.alt);
  return alt ? [{ type: "text", text: alt }] : [];
}

// Retire les espaces et sauts de ligne du bord d'un morceau de paragraphe.
// Les nœuds vides des deux bords sont sautés par deux index puis coupés en
// une fois (pas de retrait en tête répété, linéaire).
function trimInline(nodes: JSONContent[]): JSONContent[] {
  const trimmed = (node: JSONContent, side: "start" | "end") =>
    side === "start"
      ? (node.text ?? "").trimStart()
      : (node.text ?? "").trimEnd();
  const blank = (node: JSONContent, side: "start" | "end") =>
    node.type === "hardBreak" ||
    (node.type === "text" &&
      typeof node.text === "string" &&
      !trimmed(node, side));
  let start = 0;
  let end = nodes.length;
  while (start < end && blank(nodes[start], "start")) start += 1;
  while (end > start && blank(nodes[end - 1], "end")) end -= 1;
  const out = nodes.slice(start, end);
  const trimEdge = (index: number, side: "start" | "end") => {
    const node = out[index];
    if (node?.type === "text" && typeof node.text === "string") {
      out[index] = { ...node, text: trimmed(node, side) };
    }
  };
  if (out.length > 0) {
    trimEdge(0, "start");
    trimEdge(out.length - 1, "end");
  }
  return out;
}

function blockImage(node: JSONContent): JSONContent {
  const { marks: _marks, ...rest } = node;
  return rest;
}

function splitTextblock(
  node: JSONContent,
  options: { needsLeadingParagraph: boolean; acceptsBlocks: boolean },
): JSONContent[] {
  const content = node.content ?? [];
  if (!content.some(isInlineImage)) return [node];
  if (!options.acceptsBlocks) {
    return [
      {
        ...node,
        content: content.flatMap((child) =>
          isInlineImage(child) ? altTextNode(child) : [child],
        ),
      },
    ];
  }

  const piece = (inline: JSONContent[]): JSONContent | null => {
    const trimmed = trimInline(inline);
    return trimmed.length > 0 ? { ...node, content: trimmed } : null;
  };

  if (node.type === "heading") {
    const heading = piece(content.filter((child) => !isInlineImage(child)));
    const images = content.filter(isInlineImage).map(blockImage);
    return heading ? [heading, ...images] : images;
  }

  const out: JSONContent[] = [];
  let inline: JSONContent[] = [];
  for (const child of content) {
    if (!isInlineImage(child)) {
      inline.push(child);
      continue;
    }
    const before = piece(inline);
    if (before) out.push(before);
    inline = [];
    out.push(blockImage(child));
  }
  const after = piece(inline);
  if (after) out.push(after);
  if (options.needsLeadingParagraph && out[0]?.type !== "paragraph") {
    const { content: _content, ...empty } = node;
    out.unshift(empty);
  }
  return out;
}

function liftInlineImageNodes(node: JSONContent): JSONContent {
  if (!node.content || isCode(node)) return node;
  const acceptsBlocks = BLOCK_CONTAINERS.has(node.type ?? "");
  const content = node.content.flatMap((child, index) =>
    TEXTBLOCKS.has(child.type ?? "")
      ? splitTextblock(child, {
          acceptsBlocks,
          needsLeadingParagraph:
            index === 0 && PARAGRAPH_FIRST.has(node.type ?? ""),
        })
      : [liftInlineImageNodes(child)],
  );
  return { ...node, content };
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

export interface JSONContent {
  type?: string;
  attrs?: Record<string, any>;
  content?: JSONContent[];
  marks?: { type: string; attrs?: Record<string, any> }[];
  text?: string;
}

export const EMPTY_DOC: JSONContent = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export function isValidContent(content: unknown): content is JSONContent {
  if (!content || typeof content !== "object") {
    return false;
  }
  const obj = content as Record<string, unknown>;
  return obj.type === "doc" && Array.isArray(obj.content);
}

export function parseJsonContent(raw: string | undefined | null): JSONContent {
  if (typeof raw !== "string" || !raw.trim()) {
    return EMPTY_DOC;
  }
  try {
    const parsed = JSON.parse(raw);
    return isValidContent(parsed) ? parsed : EMPTY_DOC;
  } catch {
    return EMPTY_DOC;
  }
}

/**
 * Image qu'un contenu généré peut afficher (issues 642 et 677) : seulement
 * `data:image`. Une adresse de fichier local (protocole asset, `file:`, chemin,
 * chemin réseau) ou distante n'est jamais rendue d'office.
 */
export function isGeneratedImageSrc(src: unknown): boolean {
  return (
    typeof src === "string" &&
    src.trim().toLowerCase().startsWith("data:image/")
  );
}

const ATTACHMENT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function attachmentIdOf(node: JSONContent): string | null {
  const id = node.attrs?.attachmentId;
  return typeof id === "string" && ATTACHMENT_ID.test(id) ? id : null;
}

// Image jointe de session désignée par `attachment://<id>` (issue 800) : gardée
// seulement si l'identifiant décodé est dans la liste connue de l'appelant, et
// jamais s'il pourrait sortir du dossier des pièces jointes (le nom de fichier
// est assaini à l'enregistrement : ni `/`, ni `\`, ni caractère nul).
function knownImageAttachmentId(
  node: JSONContent,
  attachmentIds: ReadonlySet<string> | undefined,
): string | null {
  if (!attachmentIds || node.type !== "image") return null;
  const id = attachmentIdFromImageSrc(node.attrs?.src);
  if (!id || !attachmentIds.has(id)) return null;
  if (/[/\\\0]/.test(id) || id === "." || id === "..") return null;
  return id;
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

// Image que le parseur Markdown a laissée en texte brut (adresse `file:` refusée
// par markdown-it, HTML non interprété) : seul son texte alternatif reste
// (QA 0.8.0-1, issue 678). Jamais dans du code.
// Linéaires (CodeQL js/polynomial-redos) : le texte alternatif exclut les
// crochets et la balise les chevrons, avec une longueur bornée ; sinon
// `![\![\…`, `![](![](…` ou `<img<img…` répétés coûtaient un temps quadratique.
// L'adresse admet un niveau de parenthèses appariées, `javascript:alert(1)`
// par exemple (issue 814) : chaque élément est soit un caractère hors
// parenthèses, soit un groupe `(…)` sans parenthèse dedans. Les deux branches
// commencent par des caractères disjoints, donc aucune ambiguïté ; et une
// parenthèse restée ouverte arrête le parcours, si bien qu'une tentative
// ratée ne traverse jamais la suivante.
const RAW_MARKDOWN_IMAGE =
  /!\[([^[\]\n]{0,1000})\]\((?:[^()\n]|\([^()\n]{0,2048}\)){0,2048}\)/g;
const RAW_HTML_IMAGE = /<img\b[^<>]{0,4096}>/gi;
// Lien que markdown-it a refusé (`javascript:`, `file:`…) : resté en texte
// brut, il ne garde que son texte, comme dans le rendu en flux (issue 857).
// Même motif linéaire que l'image, après elle (une image brute contient un
// lien brut).
const RAW_MARKDOWN_LINK =
  /\[([^[\]\n]{0,1000})\]\((?:[^()\n]|\([^()\n]{0,2048}\)){0,2048}\)/g;
const HTML_ALT = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i;

function scrubRawImages(text: string): string {
  return text
    .replace(RAW_MARKDOWN_IMAGE, (_, alt: string) => alt.trim())
    .replace(RAW_HTML_IMAGE, (tag) => {
      const match = HTML_ALT.exec(tag);
      return (match?.[1] ?? match?.[2] ?? "").trim();
    })
    .replace(RAW_MARKDOWN_LINK, (_, label: string) => label.trim());
}

function isCode(node: JSONContent): boolean {
  return (
    node.type === "codeBlock" ||
    (node.marks ?? []).some((mark) => mark.type === "code")
  );
}

// Contenu généré : une image n'est gardée que si elle est en `data:image` ou si
// c'est une pièce jointe désignée par son identifiant (sans adresse) ; sinon,
// son texte alternatif la remplace. Une pièce jointe de fichier n'est gardée
// que par identifiant ; une adresse de fichier local laisse le nom seul.
// Une image `attachment://<id>` n'est gardée que si l'appelant connaît `id`.
function stripRemoteImageNodes(
  nodes: JSONContent[],
  attachmentIds?: ReadonlySet<string>,
  dataImageSrcs?: ReadonlySet<string>,
): JSONContent[] {
  const out: JSONContent[] = [];
  for (const node of nodes) {
    if (node.type === "image" || node.type === "fileAttachment") {
      const attachmentId =
        knownImageAttachmentId(node, attachmentIds) ?? attachmentIdOf(node);
      if (attachmentId) {
        const { src: _src, path: _path, ...attrs } = node.attrs ?? {};
        out.push({ ...node, attrs: { ...attrs, attachmentId } });
        continue;
      }
      if (
        node.type === "image" &&
        isGeneratedImageSrc(node.attrs?.src) &&
        (!dataImageSrcs || dataImageSrcs.has(node.attrs?.src))
      ) {
        out.push(node);
        continue;
      }
      const label = textOf(
        node.type === "image" ? node.attrs?.alt : node.attrs?.name,
      );
      if (label) out.push({ type: "text", text: label });
      continue;
    }
    if (
      node.type === "text" &&
      typeof node.text === "string" &&
      !isCode(node)
    ) {
      const text = scrubRawImages(node.text);
      if (text) out.push(text === node.text ? node : { ...node, text });
      continue;
    }
    if (!node.content || isCode(node)) {
      out.push(node);
      continue;
    }
    const content = stripRemoteImageNodes(
      node.content,
      attachmentIds,
      dataImageSrcs,
    );
    if (content.length > 0) {
      out.push({ ...node, content });
    } else {
      const { content: _content, ...rest } = node;
      out.push(rest);
    }
  }
  return out;
}

export function stripRemoteImages(
  doc: JSONContent,
  attachmentIds?: ReadonlySet<string>,
  dataImageSrcs?: ReadonlySet<string>,
): JSONContent {
  if (!doc.content) return doc;
  // Une image de bloc retirée laisse son texte alternatif dans un paragraphe.
  const content = stripRemoteImageNodes(
    doc.content,
    attachmentIds,
    dataImageSrcs,
  ).map((node) =>
    node.type === "text" ? { type: "paragraph", content: [node] } : node,
  );
  return {
    ...doc,
    content: content.length > 0 ? content : [{ type: "paragraph" }],
  };
}

export interface Md2JsonOptions {
  /** Contenu généré : retire les images qui ne sont pas sûres à afficher. */
  stripRemoteImages?: boolean;
  /**
   * Avec `stripRemoteImages` seulement : identifiants (décodés) des pièces
   * jointes connues de la session. Une image `attachment://<id>` dont `id` est
   * dans la liste devient un nœud sans adresse, avec `attachmentId`.
   */
  attachmentIds?: ReadonlySet<string>;
  /**
   * Avec `stripRemoteImages` seulement : adresses `data:image` admises. Une
   * image `data:` dont l'adresse n'est pas dans l'ensemble laisse son texte
   * alternatif, à sa place dans la phrase. Sert à l'application d'une
   * proposition (issue 800) : une image `data:` n'y entre que si la note
   * porte déjà la même adresse, quelle que soit la forme Markdown qui
   * l'écrit. Sans l'option, toute image `data:image` reste gardée.
   */
  dataImageSrcs?: ReadonlySet<string>;
}

export function md2json(
  markdown: string,
  options: Md2JsonOptions = {},
): JSONContent {
  try {
    const doc = getParser().parse(markdown);
    const json = doc.toJSON() as JSONContent;
    if (!json.content || json.content.length === 0) {
      return { type: "doc", content: [{ type: "paragraph" }] };
    }
    const lifted = liftBlockImages(json);
    // Après le filtre : une image refusée reste du texte dans sa phrase, seule
    // une image gardée sort du paragraphe (issue 800).
    return liftInlineImageNodes(
      options.stripRemoteImages
        ? stripRemoteImages(
            lifted,
            options.attachmentIds,
            options.dataImageSrcs,
          )
        : lifted,
    );
  } catch (error) {
    console.error(error);
    return {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: markdown }],
        },
      ],
    };
  }
}

export function json2md(jsonContent: JSONContent): string {
  try {
    const wrapped = wrapBlockImages(withoutNoteOnlyNodes(jsonContent));
    const doc = PMNode.fromJSON(markdownSchema, wrapped);
    return getSerializer().serialize(doc);
  } catch (error) {
    console.error(error);
    return "";
  }
}
