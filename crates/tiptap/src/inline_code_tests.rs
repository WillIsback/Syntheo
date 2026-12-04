//! Code en ligne contenant un saut de ligne suivi d'un début de liste ou de
//! titre (issue 842) : le sérialiseur vendu paniquait (« byte range starts
//! at … but ends at … ») au lieu d'écrire la note.

use super::*;

fn code_doc(value: &str) -> serde_json::Value {
    serde_json::json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{ "type": "text", "text": value, "marks": [{ "type": "code" }] }]
        }]
    })
}

fn code_text_read_back(markdown: &str) -> String {
    let json = md_to_tiptap_json(markdown).unwrap();
    let mut out = String::new();
    fn walk(node: &serde_json::Value, out: &mut String) {
        if let Some(text) = node.get("text").and_then(|t| t.as_str()) {
            out.push_str(text);
        }
        if let Some(children) = node.get("content").and_then(|c| c.as_array()) {
            for child in children {
                walk(child, out);
            }
        }
    }
    walk(&json, &mut out);
    out
}

/// Les deux entrées de l'issue : une seule ligne de code en ligne, le saut
/// de ligne remplacé par une espace comme dans le code amont, et aucun
/// début de liste ni de titre relu.
#[test]
fn code_with_list_or_heading_line_does_not_panic() {
    for (value, expected) in [
        ("abcdef\n- x", "`abcdef - x`\n"),
        ("ligne un\n# b", "`ligne un # b`\n"),
    ] {
        let markdown = tiptap_json_to_md(&code_doc(value)).unwrap();
        assert_eq!(markdown, expected, "{value:?}");
        assert_eq!(
            code_text_read_back(&markdown),
            expected.trim_end().trim_matches('`')
        );
    }
}

/// Fin de ligne CRLF : le « \r » et le « \n » deviennent une seule espace.
#[test]
fn code_with_crlf_before_a_list_line_does_not_panic() {
    let markdown = tiptap_json_to_md(&code_doc("abcdef\r\n- x")).unwrap();
    assert_eq!(markdown, "`abcdef - x`\n");
}

/// Témoin : l'entrée courte qui ne paniquait pas sort comme avant.
#[test]
fn short_code_with_list_line_is_unchanged() {
    let markdown = tiptap_json_to_md(&code_doc("abc\n- x")).unwrap();
    assert_eq!(markdown, "`abc - x`\n");
}

/// Caractère multioctet juste avant le saut de ligne : sur la base, seconde
/// panique (« not a char boundary ») en plus de celle de la tranche.
#[test]
fn multibyte_character_before_the_line_break() {
    let markdown = tiptap_json_to_md(&code_doc("é\n- x")).unwrap();
    assert_eq!(markdown, "`é - x`\n");
}

/// « \r\n » donne une seule espace, comme le code amont ; la base, qui ne
/// paniquait pas sur cette entrée, en écrivait deux.
#[test]
fn crlf_on_a_short_line_gives_one_space() {
    let markdown = tiptap_json_to_md(&code_doc("ab\r\n- x")).unwrap();
    assert_eq!(markdown, "`ab - x`\n");
}

/// Deux sauts de ligne suivis chacun d'un début de liste.
#[test]
fn two_line_breaks_before_list_lines() {
    let markdown = tiptap_json_to_md(&code_doc("a\n- x\n- y")).unwrap();
    assert_eq!(markdown, "`a - x - y`\n");
}
