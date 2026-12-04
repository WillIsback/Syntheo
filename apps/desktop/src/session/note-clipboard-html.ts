// HTML d'une note pour le bouton « Copier » (issue 807, plan C1). Il est
// produit depuis le document ProseMirror de la note, pas depuis son Markdown :
// le Markdown de `json2md` porte des balises propres à l'éditeur (mention,
// souligné, `<Clip />`) qu'un rendu Markdown collerait en texte littéral.
//
// Aucune adresse d'image n'entre dans ce HTML, ni distante ni locale : une
// image jointe que l'appelant a lue arrive en `data:` (table `images`, par
// identifiant de pièce jointe) ; toute autre image, `data:` comprise, devient
// son texte alternatif. Une pièce jointe de fichier se réduit à son nom, comme
// le lien `[nom](…)` de `json2md`. Une vidéo (`clip`) ne laisse rien : elle ne
// passe pas par le presse-papiers, son nom est celui d'un fichier local, et la
// mesure de la bêta ne lit rien de son `<Clip />` dans la version générée.
// Une mention garde son libellé, que la mesure lit aussi (règle v5). Un lien ne garde son adresse que pour `http`, `https` et
// `mailto` ; sinon, seul son texte reste.

type JsonMark = { type?: unknown; attrs?: Record<string, unknown> };

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
  marks?: unknown;
  text?: unknown;
};

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function stringAttr(node: JsonNode, key: string): string {
  const value = node.attrs?.[key];
  return typeof value === "string" ? value : "";
}

function children(node: JsonNode): JsonNode[] {
  return Array.isArray(node.content)
    ? node.content.filter(
        (child): child is JsonNode => !!child && typeof child === "object",
      )
    : [];
}

/** Identifiant d'une image jointe : partagé d'abord, comme la note. */
export function clipboardImageId(node: JsonNode): string | null {
  if (node.type !== "image") return null;
  for (const key of ["sharedAttachmentId", "attachmentId"]) {
    const value = node.attrs?.[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

/** Identifiants des images jointes du document, dans l'ordre, sans doublon. */
export function clipboardImageIds(doc: unknown): string[] {
  const ids = new Set<string>();
  const visit = (node: JsonNode) => {
    const id = clipboardImageId(node);
    if (id) ids.add(id);
    children(node).forEach(visit);
  };
  if (doc && typeof doc === "object") visit(doc as JsonNode);
  return [...ids];
}

const SAFE_LINK = /^(?:https?:|mailto:)/i;
// Seule forme d'adresse d'image admise, même si l'appelant en donnait une autre.
const DATA_IMAGE =
  /^data:image\/(?:gif|jpeg|png|webp);base64,[A-Za-z0-9+/]*={0,2}$/;

const SIMPLE_MARKS: Record<string, string> = {
  bold: "strong",
  italic: "em",
  underline: "u",
  strike: "s",
  code: "code",
  highlight: "mark",
};

function withMarks(html: string, marks: unknown): string {
  if (!Array.isArray(marks)) return html;
  let out = html;
  // Première marque à l'extérieur, comme ProseMirror.
  for (const mark of [...(marks as JsonMark[])].reverse()) {
    const type = typeof mark?.type === "string" ? mark.type : "";
    const tag = SIMPLE_MARKS[type];
    if (tag) {
      out = `<${tag}>${out}</${tag}>`;
    } else if (type === "link") {
      const href = mark.attrs?.href;
      if (typeof href === "string" && SAFE_LINK.test(href.trim())) {
        out = `<a href="${escapeHtml(href.trim())}">${out}</a>`;
      }
    }
  }
  return out;
}

const TEXTBLOCKS = new Set(["paragraph", "heading"]);

function spanAttrs(node: JsonNode): string {
  let out = "";
  for (const key of ["colspan", "rowspan"]) {
    const value = node.attrs?.[key];
    if (typeof value === "number" && Number.isInteger(value) && value > 1) {
      out += ` ${key}="${Math.min(value, 1000)}"`;
    }
  }
  return out;
}

function render(
  node: JsonNode,
  images: ReadonlyMap<string, string>,
  inText: boolean,
): string {
  const type = typeof node.type === "string" ? node.type : "";
  const inner = (textblock = TEXTBLOCKS.has(type)) =>
    children(node)
      .map((child) => render(child, images, textblock))
      .join("");
  // Texte posé hors d'un bloc de texte (image ou nom de fichier) : dans un
  // paragraphe, pour que le collage et la mesure en fassent un bloc.
  const asBlock = (html: string) =>
    !html ? "" : inText ? html : `<p>${html}</p>`;

  switch (type) {
    case "text":
      return withMarks(
        escapeHtml(typeof node.text === "string" ? node.text : ""),
        node.marks,
      );
    case "paragraph":
      return `<p>${inner()}</p>`;
    case "heading": {
      const level = Number(node.attrs?.level);
      const n = Number.isInteger(level) ? Math.min(Math.max(level, 1), 6) : 1;
      return `<h${n}>${inner()}</h${n}>`;
    }
    case "blockquote":
      return `<blockquote>${inner()}</blockquote>`;
    case "codeBlock":
      return `<pre><code>${inner(true)}</code></pre>`;
    case "horizontalRule":
      return "<hr>";
    case "hardBreak":
      return "<br>";
    case "bulletList":
    case "taskList":
      return `<ul>${inner()}</ul>`;
    case "orderedList": {
      const start = Number(node.attrs?.start);
      const attr =
        Number.isInteger(start) && start !== 1 ? ` start="${start}"` : "";
      return `<ol${attr}>${inner()}</ol>`;
    }
    case "listItem":
      return `<li>${inner()}</li>`;
    case "taskItem": {
      // Case sans texte : la mesure de la bêta ne la lit pas, comme `[ ]`.
      const checked = node.attrs?.checked === true ? " checked" : "";
      return `<li><input type="checkbox" disabled${checked}>${inner()}</li>`;
    }
    case "table":
      return `<table><tbody>${inner()}</tbody></table>`;
    case "tableRow":
      return `<tr>${inner()}</tr>`;
    case "tableCell":
      return `<td${spanAttrs(node)}>${inner()}</td>`;
    case "tableHeader":
      return `<th${spanAttrs(node)}>${inner()}</th>`;
    case "image": {
      const id = clipboardImageId(node);
      const read = id ? images.get(id) : undefined;
      const src = read && DATA_IMAGE.test(read) ? read : null;
      const alt = escapeHtml(stringAttr(node, "alt"));
      return asBlock(src ? `<img alt="${alt}" src="${escapeHtml(src)}">` : alt);
    }
    case "mention-@":
      return escapeHtml(stringAttr(node, "label"));
    case "clip":
      return "";
    case "fileAttachment":
      return asBlock(escapeHtml(stringAttr(node, "name")));
    default:
      return inner(inText);
  }
}

/**
 * HTML d'un document de note pour le presse-papiers. `images` associe à un
 * identifiant de pièce jointe l'adresse `data:` de l'image lue ; seules ces
 * adresses entrent dans le HTML.
 */
export function noteClipboardHtml(
  doc: unknown,
  images: ReadonlyMap<string, string>,
): string {
  if (!doc || typeof doc !== "object") return "";
  return render(doc as JsonNode, images, false);
}
