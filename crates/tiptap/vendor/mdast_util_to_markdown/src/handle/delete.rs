//! JS equivalent: https://github.com/syntax-tree/mdast-util-gfm-strikethrough/blob/main/lib/index.js
//!
//! Ajout Syntheo (issue 830) : la marque `strike` de l'éditeur devient un nœud
//! `Delete`, que ce sérialiseur ne savait pas écrire.

use super::Handle;
use crate::state::{Info, State};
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
        // Une sélection barrée finit souvent par une espace : « ~~ texte ~~ »
        // ne se relit pas en barré (les `~~` doivent toucher le texte), donc
        // les espaces des bords sortent des marqueurs.
        let value = state.container_phrasing(node, info)?;
        let inner = value.trim_matches(char::is_whitespace);
        if inner.is_empty() {
            return Ok(value);
        }
        let start = value.len() - value.trim_start_matches(char::is_whitespace).len();
        let end = start + inner.len();
        Ok(format!("{}~~{}~~{}", &value[..start], inner, &value[end..]))
    }
}

pub fn peek_delete() -> char {
    '~'
}
