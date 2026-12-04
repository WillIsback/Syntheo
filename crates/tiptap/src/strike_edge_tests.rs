//! Cas limites du texte barré (suite de l'issue 830) : chaque Markdown écrit
//! est comparé à l'octet près, puis relu par markdown-rs (`md_to_tiptap_json`)
//! pour vérifier que la marque `strike` revient sur le bon texte.

use super::*;
use serde_json::{Value, json};

fn text(value: &str, marks: Value) -> Value {
    json!({ "type": "text", "text": value, "marks": marks })
}

fn plain(value: &str) -> Value {
    json!({ "type": "text", "text": value })
}

fn strike() -> Value {
    json!([{ "type": "strike" }])
}

fn doc(block: Value) -> Value {
    json!({ "type": "doc", "content": [block] })
}

fn paragraph(content: Vec<Value>) -> Value {
    doc(json!({ "type": "paragraph", "content": content }))
}

/// Nœuds du premier bloc relu, en `(texte, barré)` : les autres marques et
/// leur ordre ne comptent pas ici.
fn struck_runs(md: &str) -> Vec<(String, bool)> {
    let json = md_to_tiptap_json(md).unwrap();
    let mut block = &json["content"][0];
    // Un élément de liste porte son texte dans un paragraphe.
    while block["type"] != "paragraph" && block["type"] != "heading" {
        block = &block["content"][0];
    }
    block["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| {
            let struck = node["marks"]
                .as_array()
                .is_some_and(|marks| marks.iter().any(|m| m["type"] == "strike"));
            (node["text"].as_str().unwrap().to_string(), struck)
        })
        .collect()
}

fn run(value: &str, struck: bool) -> (String, bool) {
    (value.to_string(), struck)
}

/// Phrase barrée finissant par un lien puis un point, ordre réel des marques
/// de l'éditeur (`strike` avant `link` dans packages/editor/src/schema) : un
/// seul passage barré, et non « ~~[doc](u)~~~~.~~ » qu'un lecteur GFM relit
/// avec « ~~~~ » en clair.
#[test]
fn struck_link_then_struck_dot_write_one_span() {
    let link = json!([{ "type": "strike" }, { "type": "link", "attrs": { "href": "u" } }]);
    let written = tiptap_json_to_md(&paragraph(vec![
        plain("Voir "),
        text("doc", link),
        text(".", strike()),
    ]))
    .unwrap();
    assert_eq!(written, "Voir ~~[doc](u).~~\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("Voir ", false), run("doc", true), run(".", true)]
    );
}

/// Marques que le Markdown n'écrit pas (souligné, surlignage) : les voisins
/// barrés restent un seul passage.
#[test]
fn struck_neighbours_with_unwritten_marks_merge() {
    let written = tiptap_json_to_md(&paragraph(vec![
        text("a", strike()),
        text("b", json!([{ "type": "underline" }, { "type": "strike" }])),
        text("c", json!([{ "type": "strike" }, { "type": "highlight" }])),
    ]))
    .unwrap();
    assert_eq!(written, "~~abc~~\n");
    assert_eq!(struck_runs(&written), vec![run("abc", true)]);
}

/// Un barré fait seulement d'espaces s'écrit sans marqueurs.
#[test]
fn whitespace_only_strike_writes_no_markers() {
    let written = tiptap_json_to_md(&paragraph(vec![
        plain("a"),
        text("   ", strike()),
        plain("b"),
    ]))
    .unwrap();
    assert_eq!(written, "a   b\n");
}

/// Blanc de bord multi-octet (espace insécable) : sorti des marqueurs sans
/// couper un caractère.
#[test]
fn multibyte_edge_whitespace_moves_outside_markers() {
    let written = tiptap_json_to_md(&paragraph(vec![
        plain("a"),
        text("\u{a0}x\u{a0}", strike()),
        plain("b"),
    ]))
    .unwrap();
    assert_eq!(written, "a\u{a0}~~x~~\u{a0}b\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("a\u{a0}", false), run("x", true), run("\u{a0}b", false)]
    );
}

#[test]
fn strike_inside_a_word() {
    let written = tiptap_json_to_md(&paragraph(vec![
        plain("ab"),
        text("cd", strike()),
        plain("ef"),
    ]))
    .unwrap();
    assert_eq!(written, "ab~~cd~~ef\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("ab", false), run("cd", true), run("ef", false)]
    );
}

#[test]
fn strike_in_heading_and_list_item() {
    let heading = doc(json!({
        "type": "heading",
        "attrs": { "level": 2 },
        "content": [plain("Titre "), text("ancien", strike())]
    }));
    let written = tiptap_json_to_md(&heading).unwrap();
    assert_eq!(written, "## Titre ~~ancien~~\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("Titre ", false), run("ancien", true)]
    );

    let list = doc(json!({
        "type": "bulletList",
        "content": [{
            "type": "listItem",
            "content": [{ "type": "paragraph", "content": [text("fait", strike())] }]
        }]
    }));
    let written = tiptap_json_to_md(&list).unwrap();
    assert_eq!(written, "- ~~fait~~\n");
    assert_eq!(struck_runs(&written), vec![run("fait", true)]);
}

/// Un « ~ » au bord d'un texte barré est échappé, sinon il allonge le
/// marqueur (« ~~~ ») et le barré ne se ferme plus. Celui du milieu, collé
/// derrière un mot après un autre « ~ », l'est aussi (TILDE_AFTER_WORD).
#[test]
fn tilde_inside_struck_text_is_escaped() {
    let written = tiptap_json_to_md(&paragraph(vec![text("~a~b~", strike())])).unwrap();
    assert_eq!(written, "~~\\~a\\~b\\~~~\n");
    assert_eq!(struck_runs(&written), vec![run("~a~b~", true)]);
}

/// Texte voisin finissant ou commençant par « ~ » : même échappement.
#[test]
fn tilde_next_to_struck_text_is_escaped() {
    let written = tiptap_json_to_md(&paragraph(vec![
        plain("x~"),
        text("a", strike()),
        plain("~y"),
    ]))
    .unwrap();
    assert_eq!(written, "x\\~~~a~~\\~y\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("x~", false), run("a", true), run("~y", false)]
    );
}

/// Barré en début ou en fin de paragraphe avec une espace de bord : l'espace
/// sort des marqueurs (encodée en `&#x20;`, comme pour un texte simple, car un
/// blanc de bord de ligne serait perdu à la relecture).
#[test]
fn edge_space_at_paragraph_start_or_end_stays_outside_markers() {
    let written =
        tiptap_json_to_md(&paragraph(vec![text(" abandonné", strike()), plain(" x")])).unwrap();
    assert_eq!(written, "&#x20;~~abandonné~~ x\n");
    assert_eq!(
        struck_runs(&written),
        vec![run(" ", false), run("abandonné", true), run(" x", false)]
    );

    let written =
        tiptap_json_to_md(&paragraph(vec![plain("x "), text("abandonné ", strike())])).unwrap();
    assert_eq!(written, "x ~~abandonné~~&#x20;\n");
    assert_eq!(
        struck_runs(&written),
        vec![run("x ", false), run("abandonné", true), run(" ", false)]
    );
}

/// Barré finissant par une barre oblique inverse : elle est encodée, sinon
/// elle échappe le premier « ~ » du marqueur fermant.
#[test]
fn trailing_backslash_does_not_escape_closing_marker() {
    let written = tiptap_json_to_md(&paragraph(vec![text("C:\\dossier\\", strike())])).unwrap();
    assert_eq!(written, "~~C:\\dossier&#x5C;~~\n");
    assert_eq!(struck_runs(&written), vec![run("C:\\dossier\\", true)]);
}

/// Limite déclarée : un barré qui finit (ou commence) par une ponctuation,
/// collé à un mot, ne se relit pas en barré. La règle GFM d'encadrement
/// refuse un marqueur entre une ponctuation et une lettre ; il faudrait
/// encoder la lettre voisine, qui appartient au nœud suivant.
#[test]
fn punctuation_edge_glued_to_a_word_is_a_known_limit() {
    for (content, expected) in [
        (
            vec![text("C:\\dossier\\", strike()), plain("suite")],
            "~~C:\\dossier&#x5C;~~suite\n",
        ),
        (
            vec![plain("mot"), text("(x)", strike()), plain("suite")],
            "mot~~(x)~~suite\n",
        ),
    ] {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
        assert!(
            struck_runs(&written).iter().all(|(_, struck)| !struck),
            "{written}"
        );
    }
}
