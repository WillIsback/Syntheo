//! Fusion des barrés voisins (suite de l'issue 830).
//!
//! Chaque nœud texte de l'éditeur porte ses marques, et `to_ast` l'enveloppe
//! seul : « ~~[doc](u)~~ » suivi d'un « . » barré s'écrivait
//! « ~~[doc](u)~~~~.~~ », qu'un lecteur GFM relit comme un seul barré avec
//! « ~~~~ » en clair. Le gras et l'italique sont des marques extérieures au
//! barré dans l'éditeur (`Emphasis(Delete(…))`) : deux gras ou italiques
//! voisins sont donc fusionnés quand leurs barrés se touchent à la jonction,
//! puis ces barrés le sont à leur tour.
//!
//! Un blanc en gras (ou en italique) seul, pris entre deux tels barrés, est
//! fusionné avec ses deux voisins : « **~~Voir~~ ~~[doc](u)~~** » au lieu de
//! « **~~Voir~~**** ****~~[doc](u)~~** », relu avec « ** ** » en clair. Un
//! blanc qui ne touche un barré que d'un côté reste dans son propre gras :
//! fusionné, il défaisait la lecture d'un gras voisin. Sans barré, aucune
//! fusion n'a lieu : une note sans barré sort comme avant.
//!
//! Les gras et italiques voisins sans barré à la jonction restent séparés :
//! fusionnés, un barré finissant par une ponctuation se retrouverait collé
//! à un mot (« ***~~[x](u)~~a*** »), ce qu'un lecteur GFM ne ferme pas.

use markdown::mdast::Node;

/// Fusionne les barrés voisins, y compris sous un gras ou un italique.
pub fn merge_adjacent_deletes(nodes: impl IntoIterator<Item = Node>) -> Vec<Node> {
    let mut merged: Vec<Node> = Vec::new();
    let mut nodes = nodes.into_iter().peekable();
    while let Some(node) = nodes.next() {
        let Some(previous) = merged.last_mut() else {
            merged.push(node);
            continue;
        };
        let joined = if deletes_meet(previous, &node) {
            vec![node]
        } else if let Some(next) =
            nodes.next_if(|next| wrapped_blank_bridges(previous, &node, next))
        {
            vec![node, next]
        } else {
            merged.push(node);
            continue;
        };
        if let Some(children) = children_mut(previous) {
            children.extend(joined.into_iter().flat_map(into_children));
            *children = merge_adjacent_deletes(core::mem::take(children));
        }
    }
    merged
}

/// Vrai si les deux nœuds sont des barrés, ou des gras (ou italiques) dont
/// le dernier enfant du premier et le premier du second se rejoignent ainsi.
fn deletes_meet(previous: &Node, next: &Node) -> bool {
    match (previous, next) {
        (Node::Delete(_), Node::Delete(_)) => true,
        (Node::Strong(a), Node::Strong(b)) => edges_meet(&a.children, &b.children),
        (Node::Emphasis(a), Node::Emphasis(b)) => edges_meet(&a.children, &b.children),
        _ => false,
    }
}

fn edges_meet(previous: &[Node], next: &[Node]) -> bool {
    match (previous.last(), next.first()) {
        (Some(last), Some(first)) => deletes_meet(last, first),
        _ => false,
    }
}

/// Vrai si trois gras (ou trois italiques) voisins forment
/// « barré · blanc non barré · barré » : le premier finit par un barré, le
/// deuxième ne contient qu'un blanc, le troisième commence par un barré.
/// Le blanc nu entre deux barrés n'est jamais fusionné lui-même dans un
/// barré (il n'est pas barré) : seul le gras qui l'enveloppe l'est.
fn wrapped_blank_bridges(previous: &Node, blank: &Node, next: &Node) -> bool {
    match (previous, blank, next) {
        (Node::Strong(a), Node::Strong(m), Node::Strong(b)) => {
            children_bridge(&a.children, &m.children, &b.children)
        }
        (Node::Emphasis(a), Node::Emphasis(m), Node::Emphasis(b)) => {
            children_bridge(&a.children, &m.children, &b.children)
        }
        _ => false,
    }
}

fn children_bridge(previous: &[Node], blank: &[Node], next: &[Node]) -> bool {
    let ([inner], Some(last), Some(first)) = (blank, previous.last(), next.first()) else {
        return false;
    };
    match (last, inner, first) {
        (Node::Delete(_), Node::Text(text), Node::Delete(_)) => {
            text.value.chars().all(char::is_whitespace)
        }
        _ => wrapped_blank_bridges(last, inner, first),
    }
}

fn children_mut(node: &mut Node) -> Option<&mut Vec<Node>> {
    match node {
        Node::Strong(strong) => Some(&mut strong.children),
        Node::Emphasis(emphasis) => Some(&mut emphasis.children),
        Node::Delete(delete) => Some(&mut delete.children),
        _ => None,
    }
}

fn into_children(node: Node) -> Vec<Node> {
    match node {
        Node::Strong(strong) => strong.children,
        Node::Emphasis(emphasis) => emphasis.children,
        Node::Delete(delete) => delete.children,
        _ => Vec::new(),
    }
}
