//! Égalités strictes pour les règles de `convert_list_item` (issue 800,
//! suite de l'issue 827) que `block_image_list_guard_tests.rs` ne vérifiait
//! que par relecture : chaque test échoue quand sa règle est retirée. Les
//! sorties attendues sont celles de `to_ast.rs` au commit 3ff16315.

use crate::block_image_list_guard_tests::{
    KINDS, code, heading, input_a, input_b, input_container_then_text, quote, rule, sub, two,
};
use crate::block_image_list_tests::{assert_image_stays_in_first_item, empty_paragraph};
use crate::block_image_tests::{block_image, block_text, to_md};
use markdown::mdast::Node;

fn t() -> serde_json::Value {
    block_text("paragraph", "t")
}

fn image() -> serde_json::Value {
    block_image("a", "a.png")
}

// Règle « sans image = sortie d'avant » (retour anticipé de
// `convert_list_item`) : ces entrées sans image changent de sortie si
// l'élément passe par le traitement des éléments avec image (tête vide
// retirée devant un paragraphe, deux têtes vides réduites à une devant un
// bloc de code, élément espacé quand un paragraphe suit une sous-liste ou
// une citation).
#[test]
fn item_without_image_skips_the_block_image_rules() {
    let expected = [
        // Puces.
        "-\n\n  t\n- Suite\n",
        "- t\n  - Sous\n  t\n- Suite\n",
        "- t\n  > q\n  t\n- Suite\n",
        "-\n\n\n  ```js\n  x = 1\n  ```\n- Suite\n",
        // Numérotée.
        "1.\n\n   t\n2. Suite\n",
        "1. t\n   1. Sous\n   t\n2. Suite\n",
        "1. t\n   > q\n   t\n2. Suite\n",
        "1.\n\n\n   ```js\n   x = 1\n   ```\n2. Suite\n",
        // Tâches (case de la tête vide absente : défaut connu, issue 831).
        "-\n\n  t\n- [ ] Suite\n",
        "- [ ] t\n  - [ ] Sous\n  t\n- [ ] Suite\n",
        "- [ ] t\n  > q\n  t\n- [ ] Suite\n",
        "-\n\n\n  ```js\n  x = 1\n  ```\n- [ ] Suite\n",
    ];
    let mut expected = expected.iter();
    for (list_type, item_type) in KINDS {
        let inputs = [
            vec![empty_paragraph(), t()],
            vec![t(), sub(list_type, item_type), t()],
            vec![t(), quote(), t()],
            vec![empty_paragraph(), empty_paragraph(), code()],
        ];
        for content in inputs {
            let label = format!("{list_type} {content:?}");
            let md = to_md(two(list_type, item_type, content, false));
            assert_eq!(&md, expected.next().unwrap(), "{label}");
        }
    }
}

fn first_item_children(md: &str) -> Vec<Node> {
    let root = markdown::to_mdast(md, &markdown::ParseOptions::gfm()).unwrap();
    root.children().unwrap()[0].children().unwrap()[0]
        .children()
        .unwrap()
        .to_vec()
}

// Règle « une seule tête vide reste devant un bloc non paragraphe » : deux
// têtes vides devant un bloc de code, un titre, un filet, une sous-liste ou
// une citation, puis une image. Devant code, titre et filet, la tête gardée
// laisse la puce seule sur sa ligne ; devant une sous-liste ou une citation,
// l'élément passe en espacé et cette tête disparaît à son tour (puce simple
// ou numérotée), ou reste serrée (tâche, issue 831).
#[test]
fn only_one_empty_head_stays_before_a_non_paragraph_block() {
    let expected = [
        "-\n  ```js\n  x = 1\n  ```\n  ![a](a.png)\n- Suite\n",
        "-\n  ## T\n  ![a](a.png)\n- Suite\n",
        "-\n  ***\n  ![a](a.png)\n- Suite\n",
        "- - Sous\n\n  ![a](a.png)\n- Suite\n",
        "- > q\n\n  ![a](a.png)\n- Suite\n",
        "1.\n   ```js\n   x = 1\n   ```\n   ![a](a.png)\n2. Suite\n",
        "1.\n   ## T\n   ![a](a.png)\n2. Suite\n",
        "1.\n   ***\n   ![a](a.png)\n2. Suite\n",
        "1. 1. Sous\n\n   ![a](a.png)\n2. Suite\n",
        "1. > q\n\n   ![a](a.png)\n2. Suite\n",
        "-\n  ```js\n  x = 1\n  ```\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  ## T\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  ***\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  - [ ] Sous\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  > q\n  ![a](a.png)\n- [ ] Suite\n",
    ];
    let mut expected = expected.iter();
    for (list_type, item_type) in KINDS {
        let blocks = [
            ("code", code()),
            ("titre", heading()),
            ("filet", rule()),
            ("sous-liste", sub(list_type, item_type)),
            ("citation", quote()),
        ];
        for (variant, block) in blocks {
            let content = vec![empty_paragraph(), empty_paragraph(), block, image()];
            let md = to_md(two(list_type, item_type, content, false));
            assert_eq!(&md, expected.next().unwrap(), "{list_type} {variant}");
            assert_image_stays_in_first_item(&md);
            let first = first_item_children(&md);
            let found = first.iter().any(|n| match (variant, n) {
                ("code", Node::Code(c)) => c.lang.as_deref() == Some("js") && c.value == "x = 1",
                ("titre", Node::Heading(h)) => h.depth == 2,
                ("filet", Node::ThematicBreak(_)) => true,
                ("sous-liste", Node::List(_)) => true,
                ("citation", Node::Blockquote(_)) => true,
                _ => false,
            });
            assert!(found, "{list_type} {variant} : {md:?} relu en {first:?}");
        }
    }
}

// Tête vide gardée devant un bloc de code, un titre ou un filet, en puce et
// en numérotée (entrée B avec image) : retirée, le bloc s'écrirait sur la
// ligne de la puce.
#[test]
fn empty_head_before_a_non_paragraph_block_exact_output() {
    let expected = [
        "-\n  ```js\n  x = 1\n  ```\n  ![a](a.png)\n- Suite\n",
        "-\n  ## T\n  ![a](a.png)\n- Suite\n",
        "-\n  ***\n  ![a](a.png)\n- Suite\n",
        "1.\n   ```js\n   x = 1\n   ```\n   ![a](a.png)\n2. Suite\n",
        "1.\n   ## T\n   ![a](a.png)\n2. Suite\n",
        "1.\n   ***\n   ![a](a.png)\n2. Suite\n",
    ];
    let mut expected = expected.iter();
    for (list_type, item_type) in &KINDS[..2] {
        for variant in ["code", "titre", "filet"] {
            let md = to_md(input_b(list_type, item_type, variant, true));
            assert_eq!(&md, expected.next().unwrap(), "{list_type} {variant}");
        }
    }
}

// Paragraphe vide intérieur gardé (entrée A avec image) : il écrit les
// lignes vides qui séparent « t » de la sous-liste ou de la citation.
#[test]
fn inner_empty_paragraph_exact_output() {
    let expected = [
        "- a\n  - Sous\n\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "- a\n  > q\n\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "-\n  > q\n\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "-\n  - Sous\n\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "1. a\n   1. Sous\n\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1. a\n   > q\n\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1.\n   > q\n\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1.\n   1. Sous\n\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "- [ ] a\n  - [ ] Sous\n\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        "- [ ] a\n  > q\n\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  > q\n\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        "-\n  - [ ] Sous\n\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
    ];
    let mut expected = expected.iter();
    for (list_type, item_type) in KINDS {
        for variant in VARIANTS {
            let md = to_md(input_a(list_type, item_type, variant, true));
            assert_eq!(&md, expected.next().unwrap(), "{list_type} {variant}");
        }
    }
}

const VARIANTS: [&str; 4] = [
    "sous-liste",
    "citation",
    "tête vide, citation",
    "tête vide, sous-liste",
];

// Bras « paragraphe non vide après un conteneur » de
// `block_follows_container` (entrée C avec image) : l'élément passe en
// espacé, « t » reste hors de la sous-liste ou de la citation. Les tâches à
// tête vide sont couvertes par le test suivant.
#[test]
fn text_directly_after_a_container_exact_output() {
    let expected = [
        "- a\n\n  - Sous\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "- a\n\n  > q\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "- > q\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "- - Sous\n\n  t\n\n  ![a](a.png)\n- Suite\n",
        "1. a\n\n   1. Sous\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1. a\n\n   > q\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1. > q\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "1. 1. Sous\n\n   t\n\n   ![a](a.png)\n2. Suite\n",
        "- [ ] a\n\n  - [ ] Sous\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        "- [ ] a\n\n  > q\n\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
    ];
    let mut expected = expected.iter();
    for (list_type, item_type) in KINDS {
        for variant in VARIANTS {
            if item_type == "taskItem" && variant.starts_with("tête vide") {
                continue;
            }
            let md = to_md(input_container_then_text(
                list_type, item_type, variant, false, true,
            ));
            assert_eq!(&md, expected.next().unwrap(), "{list_type} {variant}");
        }
    }
}

// Tâche à tête vide dans un élément qui serait espacé : elle reste serrée
// (compromis de `convert_list_item`). Les sorties figées portent les défauts
// connus de l'issue 831 (case de l'élément absente ; image ou « t » relus
// dans le dernier sous-élément ou comme ligne paresseuse de la citation) :
// le correctif de l'issue 831 devra les mettre à jour.
#[test]
fn task_with_an_empty_head_stays_tight_exact_output() {
    let cases = [
        (
            vec![empty_paragraph(), sub("taskList", "taskItem"), image()],
            "-\n  - [ ] Sous\n  ![a](a.png)\n- [ ] Suite\n",
        ),
        (
            vec![empty_paragraph(), quote(), image()],
            "-\n  > q\n  ![a](a.png)\n- [ ] Suite\n",
        ),
        (
            vec![empty_paragraph(), quote(), t(), image()],
            "-\n  > q\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        ),
        (
            vec![empty_paragraph(), sub("taskList", "taskItem"), t(), image()],
            "-\n  - [ ] Sous\n  t\n\n  ![a](a.png)\n- [ ] Suite\n",
        ),
    ];
    for (content, expected) in cases {
        let label = format!("{content:?}");
        let md = to_md(two("taskList", "taskItem", content, false));
        assert_eq!(md, expected, "{label}");
    }
}
