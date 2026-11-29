#![recursion_limit = "256"]

mod from_ast;
mod from_md;
mod phrasing_merge;
mod to_ast;
mod validate;

pub use from_ast::mdast_to_markdown;
pub use from_md::md_to_tiptap_json;
pub use to_ast::tiptap_json_to_mdast;
pub use validate::validate_tiptap_json;

pub fn tiptap_json_to_md(json: &serde_json::Value) -> Result<String, String> {
    let mdast = tiptap_json_to_mdast(json);
    mdast_to_markdown(&mdast)
}

#[cfg(test)]
mod block_image_list_guard_tests;
#[cfg(test)]
mod block_image_list_rules_tests;
#[cfg(test)]
mod block_image_list_tests;
#[cfg(test)]
mod block_image_tests;
#[cfg(test)]
mod inline_code_tests;
pub mod merge;
#[cfg(test)]
mod strike_blank_tests;
#[cfg(test)]
mod strike_edge_tests;
#[cfg(test)]
mod strike_nested_tests;
#[cfg(test)]
mod strike_run_tests;
#[cfg(test)]
mod strike_tests;
#[cfg(test)]
mod tests;
