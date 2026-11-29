//! JS equivalent: https://github.com/syntax-tree/mdast-util-gfm-strikethrough/blob/main/lib/index.js
//!
//! Local patch (issue 830) : fichier ajouté. La marque `strike` de l'éditeur
//! devient un nœud `Delete`, que ce sérialiseur ne savait pas écrire.

use super::Handle;
use crate::{
    state::{Info, State},
    util::safe::SafeConfig,
};
use alloc::format;
use markdown::{
    mdast::{Delete, Node},
    message::Message,
};

impl Handle for Delete {
    fn handle(
        &self,
        state: &mut State,
        info: &Info,
        _parent: Option<&Node>,
        node: &Node,
    ) -> Result<alloc::string::String, Message> {
        // Le contenu est écrit entre les marqueurs, comme dans le code JS
        // (`before: '~~'`, `after: '~'`) : un « ~ » de bord y est échappé, et
        // une espace de bord n'y est pas encodée en `&#x20;` d'après la fin de
        // ligne voisine, ce qui empêchait de la sortir des marqueurs.
        let value = state.container_phrasing(node, &Info::new("~~", "~"))?;
        let inner = value.trim_matches(char::is_whitespace);
        if inner.is_empty() {
            // Barré fait seulement d'espaces : écrit comme un texte simple.
            // La crate tiptap n'en produit plus (to_ast.rs retire gras,
            // italique et barré d'un texte blanc) : sous un gras ou un
            // italique, « **&#x20;** » ne se relirait pas.
            return Ok(state.safe(&value, &SafeConfig::new(info.before, info.after, None)));
        }
        // Une sélection barrée finit souvent par une espace : « ~~ texte ~~ »
        // ne se relit pas en barré (les `~~` doivent toucher le texte), donc
        // les espaces des bords sortent des marqueurs, encodées d'après leurs
        // vrais voisins (une espace en bord de ligne devient `&#x20;`).
        let start = value.len() - value.trim_start_matches(char::is_whitespace).len();
        let end = start + inner.len();
        let leading = state.safe(&value[..start], &SafeConfig::new(info.before, "~", None));
        let trailing = state.safe(&value[end..], &SafeConfig::new("~", info.after, None));
        // Une barre oblique inverse finale échapperait le premier « ~ » du
        // marqueur fermant. `safe` la double déjà (`\\` devant le « ~ »), mais
        // `unescape_markdown` (crate tiptap) ramène `\\` à `\` : les barres
        // finales sont donc encodées, une par paire écrite.
        let inner = escape_edge_tildes(inner);
        let kept = inner.trim_end_matches('\\');
        let backslashes = (inner.len() - kept.len()).div_ceil(2);
        let inner = format!("{}{}", kept, "&#x5C;".repeat(backslashes));
        Ok(format!("{}~~{}~~{}", leading, inner, trailing))
    }
}

pub fn peek_delete() -> char {
    '~'
}

/// Un « ~ » de bord séparé du marqueur par une espace n'a pas été échappé
/// (son voisin était l'espace) ; l'espace sortie, il touche le marqueur et
/// l'allonge (« ~~.~~~ »). Il est donc échappé ici, s'il ne l'est pas déjà.
fn escape_edge_tildes(inner: &str) -> alloc::string::String {
    let mut value = alloc::string::String::from(inner);
    if value.starts_with('~') {
        value.insert(0, '\\');
    }
    if let Some(head) = value.strip_suffix('~') {
        let backslashes = head.len() - head.trim_end_matches('\\').len();
        if backslashes % 2 == 0 {
            value.insert(head.len(), '\\');
        }
    }
    value
}
