// Attributs d'une figure (croquis, schéma) de la synthèse, et historique
// (QA 0.10.0-16, L91, option B de William).
//
// Un pas annulable (schéma posé, Régénérer, Style, Type, Garder le croquis
// seul) change chaque attribut par un pas ciblé (AttrStep) : Ctrl+Z ne
// remet que ce qu'il a changé.
//
// Un pas hors historique (Terminer après « Modifier le croquis », « Revenir
// au croquis précédent ») remplace le nœud entier. ProseMirror rebase alors
// l'historique : un pas ciblé antérieur dont le nœud a été remplacé ne se
// projette plus sur le document, et il est abandonné. Ctrl+Z ne peut donc
// plus réécrire l'image posée par ce geste, en accord avec « Mes notes ».
import type { Transaction } from "prosemirror-state";

export function setFigureAttrs(
  tr: Transaction,
  pos: number,
  attrs: Record<string, unknown>,
  options: { history?: boolean } = {},
): Transaction {
  const node = tr.doc.nodeAt(pos);
  if (!node) return tr;
  if (options.history === false) {
    const next = node.type.create(
      { ...node.attrs, ...attrs },
      node.content,
      node.marks,
    );
    return tr
      .replaceWith(pos, pos + node.nodeSize, next)
      .setMeta("addToHistory", false);
  }
  for (const [name, value] of Object.entries(attrs)) {
    if (name in node.attrs && node.attrs[name] !== value) {
      tr.setNodeAttribute(pos, name, value);
    }
  }
  return tr;
}
