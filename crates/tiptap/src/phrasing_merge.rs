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
//! Les gras et italiques voisins sans barré à la jonction restent séparés :
//! fusionnés, un barré finissant par une ponctuation se retrouverait collé
//! à un mot (« ***~~[x](u)~~a*** »), ce qu'un lecteur GFM ne ferme pas.

use markdown::mdast::Node;

/// Fusionne les barrés voisins, y compris sous un gras ou un italique.
pub fn merge_adjacent_deletes(nodes: impl IntoIterator<Item = Node>) -> Vec<Node> {
    let mut merged: Vec<Node> = Vec::new();
    for node in nodes {
        match merged.last_mut() {
            Some(previous) if deletes_meet(previous, &node) => {
                if let Some(children) = children_mut(previous) {
                    children.extend(into_children(node));
                    *children = merge_adjacent_deletes(core::mem::take(children));
                }
            }
            _ => merged.push(node),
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
