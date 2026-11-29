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
// ligne vide, dans tout conteneur de blocs, comme `wrapBlockImages` côté
// TypeScript. Exception, commune aux deux : dans une puce vide, l'image
// s'écrit sur la ligne de la puce.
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
    // la liste reste entière ; l'image se relit dans le sous-élément. La
    // sortie exacte n'est pas figée : les cases y sont fausses (tâche sans
    // case, sous-tâche cochée écrite « [ ] »), défaut A de l'issue 831.
    assert!(
        !md.contains("-\n\n"),
        "puce suivie d'une ligne vide : {md:?}"
    );
    assert!(md.contains("![a](a.png)"), "{md:?}");
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    let items = children[0].children().unwrap();
    assert_eq!(items.len(), 1, "{items:?}");
    let [markdown::mdast::Node::List(sub)] = items[0].children().unwrap().as_slice() else {
        panic!("{md:?} relu en {items:?}");
    };
    assert_eq!(sub.children.len(), 1, "{sub:?}");
    assert!(contains_image(&sub.children[0]), "{md:?} relu en {sub:?}");
}

// Nœuds que `convert_node` ou `convert_inline_node` abandonnent (issue 800) :
// le paragraphe de tête vide au rendu ou l'image voisine d'un paragraphe vide
// une fois ces nœuds retirés doivent se traiter comme dans le JSON nu.
fn app_link_paragraph() -> serde_json::Value {
    serde_json::json!({
        "type": "paragraph",
        "content": [{ "type": "appLink", "attrs": {
            "provider": "github", "kind": "issue", "url": "https://exemple.test/a/1"
        } }]
    })
}

fn file_attachment() -> serde_json::Value {
    serde_json::json!({ "type": "fileAttachment", "attrs": { "name": "compte-rendu.pdf" } })
}

fn sub_list(list_type: &str, item_type: &str) -> serde_json::Value {
    let mut sub_item = item(item_type, vec![block_text("paragraph", "Sous")]);
    if item_type == "taskItem" {
        sub_item["attrs"] = serde_json::json!({ "checked": false });
    }
    serde_json::json!({ "type": list_type, "content": [sub_item] })
}

/// Liste de deux éléments du type donné ; le second porte « Suite ».
fn two_items(list_type: &str, first: Vec<serde_json::Value>) -> serde_json::Value {
    let item_type = if list_type == "taskList" {
        "taskItem"
    } else {
        "listItem"
    };
    let mut items = vec![
        item(item_type, first),
        item(item_type, vec![block_text("paragraph", "Suite")]),
    ];
    if item_type == "taskItem" {
        for task in &mut items {
            task["attrs"] = serde_json::json!({ "checked": false });
        }
    }
    list(list_type, items)
}

fn contains_image(node: &markdown::mdast::Node) -> bool {
    matches!(node, markdown::mdast::Node::Image(_))
        || node
            .children()
            .is_some_and(|children| children.iter().any(contains_image))
}

/// Relecture : une seule liste de deux éléments, l'image dans le premier.
fn assert_image_stays_in_first_item(md: &str) {
    assert!(
        !md.contains("-\n\n"),
        "puce suivie d'une ligne vide : {md:?}"
    );
    let root = markdown::to_mdast(md, &markdown::ParseOptions::gfm()).unwrap();
    let children = root.children().unwrap();
    assert_eq!(children.len(), 1, "{md:?} relu en {children:?}");
    let items = children[0].children().unwrap();
    assert_eq!(items.len(), 2, "{md:?} relu en {items:?}");
    assert!(contains_image(&items[0]), "{md:?} relu en {items:?}");
    assert!(!contains_image(&items[1]), "{md:?} relu en {items:?}");
}

#[test]
fn image_after_a_head_emptied_by_a_dropped_app_link() {
    for (list_type, expected) in [
        ("bulletList", "- ![a](a.png)\n- Suite\n"),
        ("orderedList", "1. ![a](a.png)\n2. Suite\n"),
        ("taskList", "- [ ] ![a](a.png)\n- [ ] Suite\n"),
    ] {
        let md = to_md(two_items(
            list_type,
            vec![app_link_paragraph(), block_image("a", "a.png")],
        ));
        assert_eq!(md, expected, "{list_type}");
        assert_image_stays_in_first_item(&md);
    }
}

#[test]
fn image_separated_from_an_empty_head_by_a_dropped_file_attachment() {
    for (list_type, expected) in [
        ("bulletList", "- ![a](a.png)\n- Suite\n"),
        ("orderedList", "1. ![a](a.png)\n2. Suite\n"),
        ("taskList", "- [ ] ![a](a.png)\n- [ ] Suite\n"),
    ] {
        let md = to_md(two_items(
            list_type,
            vec![
                empty_paragraph(),
                file_attachment(),
                block_image("a", "a.png"),
            ],
        ));
        assert_eq!(md, expected, "{list_type}");
        assert_image_stays_in_first_item(&md);
    }
}

#[test]
fn image_after_a_sub_list_with_a_head_emptied_by_a_dropped_app_link() {
    for (list_type, item_type, expected) in [
        (
            "bulletList",
            "listItem",
            Some("- - Sous\n\n  ![a](a.png)\n- Suite\n"),
        ),
        (
            "orderedList",
            "listItem",
            Some("1. 1. Sous\n\n   ![a](a.png)\n2. Suite\n"),
        ),
        // Tâche : serrée comme `image_after_a_sub_list_in_a_task_item_with_an_empty_first_paragraph` ;
        // la sortie exacte porte la case inversée de l'issue 831, non figée ici.
        ("taskList", "taskItem", None),
    ] {
        let md = to_md(two_items(
            list_type,
            vec![
                app_link_paragraph(),
                sub_list(list_type, item_type),
                block_image("a", "a.png"),
            ],
        ));
        if let Some(expected) = expected {
            assert_eq!(md, expected, "{list_type}");
        }
        assert_image_stays_in_first_item(&md);
    }
}

// Plusieurs paragraphes vides en tête (issue 800) : la décision sur le seul
// voisin de l'image laissait « P[], P[], P[Image] », et `join_defaults` met
// une ligne vide entre deux paragraphes : la puce restait seule, l'image
// sortait de la liste et, dans une liste numérotée, « 2. Suite » devenait du
// texte.
#[test]
fn image_after_two_empty_heads_stays_in_its_item() {
    for head in [app_link_paragraph(), empty_paragraph()] {
        for (list_type, expected) in [
            ("bulletList", "- ![a](a.png)\n- Suite\n"),
            ("orderedList", "1. ![a](a.png)\n2. Suite\n"),
            ("taskList", "- [ ] ![a](a.png)\n- [ ] Suite\n"),
        ] {
            let md = to_md(two_items(
                list_type,
                vec![empty_paragraph(), head.clone(), block_image("a", "a.png")],
            ));
            assert_eq!(md, expected, "{list_type} {head}");
            assert_image_stays_in_first_item(&md);
        }
    }
}

// Paragraphe vide avant un texte puis une image : le texte et l'image
// sortaient de la liste (« -\n\n  t\n\n  ![a](a.png) »).
#[test]
fn text_and_image_after_an_empty_head_stay_in_their_item() {
    for (list_type, expected) in [
        ("bulletList", "- t\n\n  ![a](a.png)\n- Suite\n"),
        ("orderedList", "1. t\n\n   ![a](a.png)\n2. Suite\n"),
        ("taskList", "- [ ] t\n\n  ![a](a.png)\n- [ ] Suite\n"),
    ] {
        let md = to_md(two_items(
            list_type,
            vec![
                empty_paragraph(),
                block_text("paragraph", "t"),
                block_image("a", "a.png"),
            ],
        ));
        assert_eq!(md, expected, "{list_type}");
        assert_image_stays_in_first_item(&md);
    }
}

// Image après une citation dans un élément de liste : serrée, elle devenait
// une ligne paresseuse de la citation (« - Point\n  > q\n  ![a](a.png) »).
#[test]
fn image_after_a_blockquote_stays_in_its_item() {
    let md = to_md(two_items(
        "bulletList",
        vec![
            block_text("paragraph", "Point"),
            serde_json::json!({ "type": "blockquote", "content": [block_text("paragraph", "q")] }),
            block_image("a", "a.png"),
        ],
    ));
    assert_eq!(md, "- Point\n\n  > q\n\n  ![a](a.png)\n- Suite\n");
    assert_image_stays_in_first_item(&md);
    let root = markdown::to_mdast(&md, &markdown::ParseOptions::gfm()).unwrap();
    let first = root.children().unwrap()[0].children().unwrap()[0]
        .children()
        .unwrap()
        .to_vec();
    assert_eq!(first.len(), 3, "{first:?}");
    assert!(
        matches!(&first[1], markdown::mdast::Node::Blockquote(q) if !q.children.iter().any(contains_image))
    );
    assert!(matches!(&first[2], markdown::mdast::Node::Paragraph(p)
        if matches!(p.children.as_slice(), [markdown::mdast::Node::Image(_)])));
}
