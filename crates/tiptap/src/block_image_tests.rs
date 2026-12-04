//! Image de niveau bloc dans le Markdown écrit par `tiptap_json_to_md`
//! (issue 800).

use super::*;

pub(crate) fn to_md(json: serde_json::Value) -> String {
    let mdast = tiptap_json_to_mdast(&json);
    mdast_to_markdown(&mdast).unwrap()
}

// Image de niveau bloc (issue 800) : dans une note, l'image est un enfant
// direct du document (groupe `block`), ou d'un élément de liste ou d'une
// citation. Elle s'écrit seule sur sa ligne dans tout conteneur de blocs,
// comme `wrapBlockImages` côté TypeScript ; une ligne vide la sépare de ses
// voisins à la racine, dans une citation et entre deux paragraphes, pas
// après un bloc de code ou un titre dans un élément de liste serré.
// Exception, commune aux deux : dans une puce vide, l'image s'écrit sur la
// ligne de la puce.
pub(crate) fn block_image(alt: &str, src: &str) -> serde_json::Value {
    serde_json::json!({ "type": "image", "attrs": { "src": src, "alt": alt, "title": null } })
}

pub(crate) fn block_text(node_type: &str, text: &str) -> serde_json::Value {
    serde_json::json!({ "type": node_type, "content": [{ "type": "text", "text": text }] })
}

pub(crate) fn block_doc(content: Vec<serde_json::Value>) -> serde_json::Value {
    serde_json::json!({ "type": "doc", "content": content })
}

#[test]
fn block_image_between_paragraphs() {
    let json = block_doc(vec![
        block_text("paragraph", "Avant"),
        block_image("Tableau", "attachment://capture%201.png"),
        block_text("paragraph", "Après"),
    ]);
    assert_eq!(
        to_md(json),
        "Avant\n\n![Tableau](attachment://capture%201.png)\n\nAprès\n"
    );
}

#[test]
fn block_image_after_heading() {
    let json = block_doc(vec![
        serde_json::json!({
            "type": "heading",
            "attrs": { "level": 2 },
            "content": [{ "type": "text", "text": "Titre" }]
        }),
        block_image("a", "a.png"),
    ]);
    assert_eq!(to_md(json), "## Titre\n\n![a](a.png)\n");
}

#[test]
fn block_image_before_list() {
    let json = block_doc(vec![
        block_image("a", "a.png"),
        serde_json::json!({
            "type": "bulletList",
            "content": [{ "type": "listItem", "content": [block_text("paragraph", "Point")] }]
        }),
    ]);
    assert_eq!(to_md(json), "![a](a.png)\n\n- Point\n");
}

#[test]
fn block_image_first_and_last() {
    let json = block_doc(vec![
        block_image("a", "a.png"),
        block_text("paragraph", "Milieu"),
        block_image("b", "b.png"),
    ]);
    assert_eq!(to_md(json), "![a](a.png)\n\nMilieu\n\n![b](b.png)\n");
}

#[test]
fn two_block_images_in_a_row() {
    let json = block_doc(vec![block_image("a", "a.png"), block_image("b", "b.png")]);
    assert_eq!(to_md(json), "![a](a.png)\n\n![b](b.png)\n");
}

#[test]
fn block_image_inside_list_item() {
    let json = block_doc(vec![serde_json::json!({
        "type": "bulletList",
        "content": [{
            "type": "listItem",
            "content": [block_text("paragraph", "Point"), block_image("a", "a.png")]
        }]
    })]);
    assert_eq!(to_md(json), "- Point\n\n  ![a](a.png)\n");
}

// Témoin : la citation s'écrivait déjà ainsi avant `wrap_block_image` (le
// sérialiseur sépare tout enfant d'une citation par une ligne vide). Ce test
// ne distingue pas le correctif ; il garde la forme.
#[test]
fn block_image_inside_blockquote_unchanged_by_the_fix() {
    let json = block_doc(vec![serde_json::json!({
        "type": "blockquote",
        "content": [block_text("paragraph", "Cité"), block_image("a", "a.png")]
    })]);
    assert_eq!(to_md(json), "> Cité\n>\n> ![a](a.png)\n");
}

#[test]
fn inline_image_stays_in_its_paragraph() {
    let json = block_doc(vec![serde_json::json!({
        "type": "paragraph",
        "content": [
            { "type": "text", "text": "Voir " },
            block_image("a", "a.png"),
            { "type": "text", "text": " ici" }
        ]
    })]);
    assert_eq!(to_md(json), "Voir ![a](a.png) ici\n");
}
