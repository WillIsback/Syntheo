import { type AppLinkAttrs, getAppLinkLabel } from "../app-link";
import type { JSONContent } from "../markdown";
import { appLinkHttpUrl } from "../node-views/app-link-spec";

// Nœuds du schéma de la note absents du schéma Markdown (issue 839) : sans
// cette réécriture, PMNode.fromJSON levait et json2md rendait toute la note
// vide. Forme simple, pas un rendu complet des liens internes :
// - pastille d'application : son libellé, lié à son adresse http(s) ;
// - lien de note (session) : son paragraphe.
// Un document sans ces nœuds est rendu tel quel (même objet).

export function withoutNoteOnlyNodes(doc: JSONContent): JSONContent {
  if (!doc.content || !doc.content.some(hasNoteOnlyNode)) return doc;
  const content = doc.content.flatMap(rewrite);
  return { ...doc, content };
}

// Vrai si le nœud, ou l'un de ses descendants, est une pastille d'application
// ou un lien de note : seule définition, partagée par les appelants qui
// doivent éviter un aller-retour par le Markdown (issue 839).
export function hasNoteOnlyNode(node: JSONContent): boolean {
  return (
    node.type === "appLink" ||
    node.type === "session" ||
    (node.content ?? []).some(hasNoteOnlyNode)
  );
}

function rewrite(node: JSONContent): JSONContent[] {
  if (node.type === "appLink") return appLinkText(node);
  if (node.type === "session") {
    const content = (node.content ?? []).flatMap(rewrite);
    return content.length > 0 ? content : [{ type: "paragraph" }];
  }
  if (!node.content || !node.content.some(hasNoteOnlyNode)) return [node];
  return [{ ...node, content: node.content.flatMap(rewrite) }];
}

function appLinkText(node: JSONContent): JSONContent[] {
  const href = appLinkHttpUrl(node.attrs?.url);
  const text = appLinkLabel(node.attrs) || href;
  if (!text) return [];
  const marks = [
    ...(node.marks ?? []),
    ...(href ? [{ type: "link", attrs: { href } }] : []),
  ];
  return [{ type: "text", text, ...(marks.length > 0 ? { marks } : {}) }];
}

// Libellé de la pastille ; vide si ses attributs ne suffisent pas (fournisseur
// inconnu, attributs manquants).
function appLinkLabel(attrs: JSONContent["attrs"]): string {
  try {
    return getAppLinkLabel(attrs as AppLinkAttrs).trim();
  } catch {
    return "";
  }
}
