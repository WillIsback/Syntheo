//! Image de niveau bloc dans le Markdown écrit par `tiptap_json_to_md`
//! (issue 800).

use super::*;

fn to_md(json: serde_json::Value) -> String {
    let mdast = tiptap_json_to_mdast(&json);
    mdast_to_markdown(&mdast).unwrap()
}

// Image de niveau bloc (issue 800) : dans une note, l'image est un enfant
// direct du document (groupe `block`), ou d'un élément de liste ou d'une
// citation. Elle s'écrit seule sur sa ligne, séparée de ses voisins par une
// ligne vide. Côté TypeScript, `wrapBlockImages` ne pose ainsi que les images
// enfants directs du document ; le Rust le fait dans tout conteneur de blocs.
// Exception : dans une puce vide, l'image s'écrit sur la ligne de la puce.
fn block_image(alt: &str, src: &str) -> serde_json::Value {
    serde_json::json!({ "type": "image", "attrs": { "src": src, "alt": alt, "title": null } })
}

fn block_text(node_type: &str, text: &str) -> serde_json::Value {
    serde_json::json!({ "type": node_type, "content": [{ "type": "text", "text": text }] })
}

fn block_doc(content: Vec<serde_json::Value>) -> serde_json::Value {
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

fn item(node_type: &str, content: Vec<serde_json::Value>) -> serde_json::Value {
    serde_json::json!({ "type": node_type, "content": content })
}

fn empty_paragraph() -> serde_json::Value {
    serde_json::json!({ "type": "paragraph" })
}

fn list(list_type: &str, items: Vec<serde_json::Value>) -> serde_json::Value {
    block_doc(vec![
        serde_json::json!({ "type": list_type, "content": items }),
    ])
}

#[test]
fn image_dropped_in_an_empty_bullet_item() {
    let json = list(
        "bulletList",
        vec![item(
            "listItem",
            vec![empty_paragraph(), block_image("a", "a.png")],
        )],
    );
    assert_eq!(to_md(json), "- ![a](a.png)\n");
}

#[test]
fn image_dropped_in_an_empty_task_item() {
    let json = list(
        "taskList",
        vec![serde_json::json!({
            "type": "taskItem",
            "attrs": { "checked": false },
            "content": [empty_paragraph(), block_image("a", "a.png")]
        })],
    );
    assert_eq!(to_md(json), "- [ ] ![a](a.png)\n");
}

#[test]
fn image_dropped_in_an_empty_ordered_item() {
    let json = list(
        "orderedList",
        vec![item(
            "listItem",
            vec![empty_paragraph(), block_image("a", "a.png")],
        )],
    );
    assert_eq!(to_md(json), "1. ![a](a.png)\n");
}

#[test]
fn image_in_an_empty_item_keeps_the_next_items_in_the_list() {
    let json = list(
        "bulletList",
        vec![
            item(
                "listItem",
                vec![empty_paragraph(), block_image("a", "a.png")],
            ),
            item("listItem", vec![block_text("paragraph", "Suite")]),
        ],
    );
    let md = to_md(json);
    assert_eq!(md, "- ![a](a.png)\n- Suite\n");
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    assert_eq!(children[0].children().unwrap().len(), 2);
}

#[test]
fn image_after_a_sub_list_stays_in_its_item() {
    let json = list(
        "bulletList",
        vec![
            item(
                "listItem",
                vec![
                    block_text("paragraph", "Point"),
                    serde_json::json!({
                        "type": "bulletList",
                        "content": [item("listItem", vec![block_text("paragraph", "Sous-point")])]
                    }),
                    block_image("a", "a.png"),
                ],
            ),
            item("listItem", vec![block_text("paragraph", "Suite")]),
        ],
    );
    let md = to_md(json);
    // Sans ligne vide après la sous-liste, l'image devenait une ligne de
    // continuation de « Sous-point » (« - Point\n  - Sous-point\n  ![a](a.png) »).
    assert_eq!(md, "- Point\n\n  - Sous-point\n\n  ![a](a.png)\n- Suite\n");
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    let items = children[0].children().unwrap();
    assert_eq!(items.len(), 2);
    let first = items[0].children().unwrap();
    assert_eq!(first.len(), 3, "{first:?}");
    assert!(matches!(&first[2], markdown::mdast::Node::Paragraph(p)
        if matches!(p.children.as_slice(), [markdown::mdast::Node::Image(_)])));
}

#[test]
fn image_after_a_sub_list_in_an_item_with_an_empty_first_paragraph() {
    let json = list(
        "bulletList",
        vec![
            item(
                "listItem",
                vec![
                    empty_paragraph(),
                    serde_json::json!({
                        "type": "bulletList",
                        "content": [item("listItem", vec![block_text("paragraph", "Sous")])]
                    }),
                    block_image("a", "a.png"),
                ],
            ),
            item("listItem", vec![block_text("paragraph", "Suite")]),
        ],
    );
    let md = to_md(json);
    // Avec le paragraphe vide en tête, l'élément espacé s'écrivait
    // « -\n\n  - Sous\n\n  ![a](a.png) » : la puce suivie d'une ligne vide
    // se relit comme un élément vide, la sous-liste et l'image en sortent.
    assert_eq!(md, "- - Sous\n\n  ![a](a.png)\n- Suite\n");
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    let items = children[0].children().unwrap();
    assert_eq!(items.len(), 2, "{items:?}");
    let first = items[0].children().unwrap();
    assert_eq!(first.len(), 2, "{first:?}");
    assert!(matches!(&first[0], markdown::mdast::Node::List(l) if l.children.len() == 1));
    assert!(matches!(&first[1], markdown::mdast::Node::Paragraph(p)
        if matches!(p.children.as_slice(), [markdown::mdast::Node::Image(_)])));
}

#[test]
fn image_after_a_sub_list_in_a_task_item_with_an_empty_first_paragraph() {
    let json = list(
        "taskList",
        vec![serde_json::json!({
            "type": "taskItem",
            "attrs": { "checked": false },
            "content": [empty_paragraph(), serde_json::json!({
                "type": "taskList",
                "content": [{ "type": "taskItem", "attrs": { "checked": true },
                    "content": [block_text("paragraph", "Sous")] }]
            }), block_image("a", "a.png")]
        })],
    );
    let md = to_md(json);
    // Espacée, la tâche s'écrivait « -\n\n  - [ ] Sous\n\n  ![a](a.png) » :
    // la sous-liste et l'image sortaient de la liste à la relecture. Serrée,
    // la liste reste entière ; l'image se relit dans le sous-élément.
    assert_eq!(md, "-\n  - [ ] Sous\n  ![a](a.png)\n");
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    let items = children[0].children().unwrap();
    assert_eq!(items.len(), 1, "{items:?}");
    assert!(matches!(
        items[0].children().unwrap().as_slice(),
        [markdown::mdast::Node::List(_)]
    ));
}
