//! Garde-fous du correctif de l'issue 800 dans `convert_list_item` : un
//! élément de liste sans image de bloc s'écrit comme avant le correctif, et
//! dans un élément avec image, un paragraphe vide n'est retiré que là où sa
//! disparition ne change pas la relecture.

use crate::block_image_list_tests::{
    assert_image_stays_in_first_item, empty_paragraph, item, list,
};
use crate::block_image_tests::{block_image, block_text, to_md};
use markdown::mdast::Node;

pub(crate) const KINDS: [(&str, &str); 3] = [
    ("bulletList", "listItem"),
    ("orderedList", "listItem"),
    ("taskList", "taskItem"),
];

pub(crate) fn sub(list_type: &str, item_type: &str) -> serde_json::Value {
    let mut sub_item = item(item_type, vec![block_text("paragraph", "Sous")]);
    if item_type == "taskItem" {
        sub_item["attrs"] = serde_json::json!({ "checked": false });
    }
    serde_json::json!({ "type": list_type, "content": [sub_item] })
}

pub(crate) fn quote() -> serde_json::Value {
    serde_json::json!({ "type": "blockquote", "content": [block_text("paragraph", "q")] })
}

pub(crate) fn code() -> serde_json::Value {
    serde_json::json!({
        "type": "codeBlock",
        "attrs": { "language": "js" },
        "content": [{ "type": "text", "text": "x = 1" }]
    })
}

pub(crate) fn heading() -> serde_json::Value {
    serde_json::json!({
        "type": "heading",
        "attrs": { "level": 2 },
        "content": [{ "type": "text", "text": "T" }]
    })
}

pub(crate) fn rule() -> serde_json::Value {
    serde_json::json!({ "type": "horizontalRule" })
}

/// Deux éléments ; le second porte « Suite » (tâche cochée si `checked`).
pub(crate) fn two(
    list_type: &str,
    item_type: &str,
    first: Vec<serde_json::Value>,
    checked: bool,
) -> serde_json::Value {
    let mut items = vec![
        item(item_type, first),
        item(item_type, vec![block_text("paragraph", "Suite")]),
    ];
    if item_type == "taskItem" {
        items[0]["attrs"] = serde_json::json!({ "checked": false });
        items[1]["attrs"] = serde_json::json!({ "checked": checked });
    }
    list(list_type, items)
}

/// Entrée A : « a » (ou une tête vide), un conteneur, un paragraphe vide,
/// « t » ; `image` ajoute une image de bloc en fin d'élément.
pub(crate) fn input_a(
    list_type: &str,
    item_type: &str,
    variant: &str,
    image: bool,
) -> serde_json::Value {
    input_container_then_text(list_type, item_type, variant, true, image)
}

/// Conteneur puis « t », séparés par un paragraphe vide si `gap` (entrée A),
/// directement sinon (entrée C).
pub(crate) fn input_container_then_text(
    list_type: &str,
    item_type: &str,
    variant: &str,
    gap: bool,
    image: bool,
) -> serde_json::Value {
    let (head, container) = match variant {
        "sous-liste" => (block_text("paragraph", "a"), sub(list_type, item_type)),
        "citation" => (block_text("paragraph", "a"), quote()),
        "tête vide, citation" => (empty_paragraph(), quote()),
        "tête vide, sous-liste" => (empty_paragraph(), sub(list_type, item_type)),
        _ => unreachable!("{variant}"),
    };
    let mut content = vec![head, container];
    if gap {
        content.push(empty_paragraph());
    }
    content.push(block_text("paragraph", "t"));
    if image {
        content.push(block_image("a", "a.png"));
    }
    two(list_type, item_type, content, false)
}

/// Entrée B : tête vide devant un bloc qui n'est pas un paragraphe.
pub(crate) fn input_b(
    list_type: &str,
    item_type: &str,
    variant: &str,
    image: bool,
) -> serde_json::Value {
    let block = match variant {
        "code" => code(),
        "titre" => heading(),
        "filet" => rule(),
        _ => unreachable!("{variant}"),
    };
    let mut content = vec![empty_paragraph(), block];
    if image {
        content.push(block_image("a", "a.png"));
    }
    two(list_type, item_type, content, true)
}

const A_VARIANTS: [&str; 4] = [
    "sous-liste",
    "citation",
    "tête vide, citation",
    "tête vide, sous-liste",
];
const B_VARIANTS: [&str; 3] = ["code", "titre", "filet"];

// Règle 1 : sans image de bloc, l'élément garde la sortie d'avant le
// correctif de l'issue 800 (aucun paragraphe retiré, élément serré). Valeurs
// mesurées en exécutant `to_ast.rs` du commit 0d760863. Retirer le paragraphe
// vide faisait de « t » une ligne paresseuse du sous-élément ou de la citation
// (« - a\n  - Sous\n  t »), et la tête vide d'une tâche devant un bloc de code
// écrivait « - [ ] ```js », qui n'ouvre pas de bloc de code.
#[test]
fn item_without_image_keeps_the_output_before_the_fix() {
    let expected_a = [
        // Puces.
        "- a\n  - Sous\n\n\n  t\n- Suite\n",
        "- a\n  > q\n\n\n  t\n- Suite\n",
        "-\n  > q\n\n\n  t\n- Suite\n",
        "-\n  - Sous\n\n\n  t\n- Suite\n",
        // Numérotée.
        "1. a\n   1. Sous\n\n\n   t\n2. Suite\n",
        "1. a\n   > q\n\n\n   t\n2. Suite\n",
        "1.\n   > q\n\n\n   t\n2. Suite\n",
        "1.\n   1. Sous\n\n\n   t\n2. Suite\n",
        // Tâches (cases de la tête vide décalées : défaut connu, issue 831).
        "- [ ] a\n  - [ ] Sous\n\n\n  t\n- [ ] Suite\n",
        "- [ ] a\n  > q\n\n\n  t\n- [ ] Suite\n",
        "-\n  > q\n\n\n  t\n- [ ] Suite\n",
        "-\n  - [ ] Sous\n\n\n  t\n- [ ] Suite\n",
    ];
    let expected_b = [
        "-\n  ```js\n  x = 1\n  ```\n- Suite\n",
        "-\n  ## T\n- Suite\n",
        "-\n  ***\n- Suite\n",
        "1.\n   ```js\n   x = 1\n   ```\n2. Suite\n",
        "1.\n   ## T\n2. Suite\n",
        "1.\n   ***\n2. Suite\n",
        "-\n  ```js\n  x = 1\n  ```\n- [ ] Suite\n",
        "-\n  ## T\n- [ ] Suite\n",
        "-\n  ***\n- [ ] Suite\n",
    ];
    let mut a = expected_a.iter();
    let mut b = expected_b.iter();
    for (list_type, item_type) in KINDS {
        for variant in A_VARIANTS {
            let md = to_md(input_a(list_type, item_type, variant, false));
            assert_eq!(&md, a.next().unwrap(), "A {list_type} {variant}");
        }
        for variant in B_VARIANTS {
            let md = to_md(input_b(list_type, item_type, variant, false));
            assert_eq!(&md, b.next().unwrap(), "B {list_type} {variant}");
        }
    }
}

fn text_of(node: &Node) -> String {
    match node {
        Node::Text(t) => t.value.clone(),
        other => other
            .children()
            .map(|c| c.iter().map(text_of).collect())
            .unwrap_or_default(),
    }
}

fn first_item_children(md: &str) -> Vec<Node> {
    let root = markdown::to_mdast(md, &markdown::ParseOptions::gfm()).unwrap();
    root.children().unwrap()[0].children().unwrap()[0]
        .children()
        .unwrap()
        .to_vec()
}

// Règle 2, entrée A avec une image : le paragraphe vide entre le conteneur et
// « t » reste (choix : on ne retire que les paragraphes vides de tête ; un
// paragraphe vide intérieur écrit des lignes vides, sans danger). « t » se
// relit en paragraphe de l'élément, hors de la sous-liste ou de la citation,
// et l'image reste dans l'élément.
#[test]
fn item_with_image_keeps_text_after_a_container_out_of_it() {
    for (list_type, item_type) in KINDS {
        for variant in A_VARIANTS {
            let md = to_md(input_a(list_type, item_type, variant, true));
            assert_text_after_container_stays_in_item(&md, &format!("A {list_type} {variant}"));
        }
    }
}

// Entrée C : comme A, sans paragraphe vide entre le conteneur et « t ».
// L'élément passe en espacé (conteneur suivi d'un paragraphe, dans un
// élément qui contient une image) : sans ligne vide, « t » se relisait comme
// une ligne paresseuse du sous-élément ou de la citation
// (« - a\n  - Sous\n  t\n\n  ![a](a.png) »). Une tâche à tête vide reste
// serrée pour garder sa case (compromis documenté dans `convert_list_item`,
// issue 831) : elle n'est pas couverte ici.
#[test]
fn item_with_image_keeps_text_directly_after_a_container_out_of_it() {
    for (list_type, item_type) in KINDS {
        for variant in A_VARIANTS {
            if item_type == "taskItem" && variant.starts_with("tête vide") {
                continue;
            }
            let md = to_md(input_container_then_text(
                list_type, item_type, variant, false, true,
            ));
            assert_text_after_container_stays_in_item(&md, &format!("C {list_type} {variant}"));
        }
    }
}

fn assert_text_after_container_stays_in_item(md: &str, label: &str) {
    assert_image_stays_in_first_item(md);
    let first = first_item_children(md);
    let t = first
        .iter()
        .position(|n| matches!(n, Node::Paragraph(_)) && text_of(n) == "t");
    assert!(t.is_some(), "{label} : {md:?} relu en {first:?}");
    let container = first
        .iter()
        .find(|n| matches!(n, Node::List(_) | Node::Blockquote(_)));
    let Some(container) = container else {
        panic!("{label} : {md:?} relu en {first:?}");
    };
    assert!(
        !text_of(container).contains('t'),
        "{label} : {md:?} relu en {first:?}"
    );
    assert!(
        matches!(first.last(), Some(Node::Paragraph(p))
            if matches!(p.children.as_slice(), [Node::Image(_)])),
        "{label} : {md:?} relu en {first:?}"
    );
}

// Règle 2, entrée B avec une image : la tête vide n'est pas retirée devant un
// bloc de code, un titre ou un filet ; le bloc se relit comme tel dans
// l'élément (« - [ ] ```js » n'ouvrait pas de bloc de code).
#[test]
fn item_with_image_keeps_an_empty_head_before_a_non_paragraph_block() {
    for (list_type, item_type) in KINDS {
        for variant in B_VARIANTS {
            let md = to_md(input_b(list_type, item_type, variant, true));
            assert_image_stays_in_first_item(&md);
            let first = first_item_children(&md);
            let found = first.iter().any(|n| match (variant, n) {
                ("code", Node::Code(c)) => c.lang.as_deref() == Some("js") && c.value == "x = 1",
                ("titre", Node::Heading(h)) => h.depth == 2 && text_of(n) == "T",
                ("filet", Node::ThematicBreak(_)) => true,
                _ => false,
            });
            assert!(found, "B {list_type} {variant} : {md:?} relu en {first:?}");
        }
    }
}
