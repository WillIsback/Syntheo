//! Blancs marqués et barres obliques inverses (suite de l'issue 830, critère
//! du lot : une note sans barré ni « ~ » sort à l'octet près comme avant la
//! branche). Les attendus sans barré sont la sortie de 351a71aa.

use super::*;
use serde_json::{Value, json};

fn text(value: &str, marks: &[&str]) -> Value {
    let marks: Vec<Value> = marks.iter().map(|m| json!({ "type": m })).collect();
    json!({ "type": "text", "text": value, "marks": marks })
}

/// Nœud lié, la marque `link` avant les autres (elle enveloppe alors le
/// gras : `[**u**](u)`).
fn linked(value: &str, marks: &[&str], href: &str) -> Value {
    let mut node = text(value, marks);
    node["marks"]
        .as_array_mut()
        .unwrap()
        .insert(0, json!({ "type": "link", "attrs": { "href": href } }));
    node
}

fn plain(value: &str) -> Value {
    json!({ "type": "text", "text": value })
}

fn paragraph(content: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": content }] })
}

/// Nœuds du paragraphe relu, en `(texte, marques triées)`.
fn runs(md: &str) -> Vec<(String, Vec<String>)> {
    let json = md_to_tiptap_json(md).unwrap();
    json["content"][0]["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|node| {
            let mut marks: Vec<String> = node["marks"]
                .as_array()
                .map(|marks| {
                    marks
                        .iter()
                        .map(|m| m["type"].as_str().unwrap().to_string())
                        .collect()
                })
                .unwrap_or_default();
            marks.sort();
            (node["text"].as_str().unwrap().to_string(), marks)
        })
        .collect()
}

fn run(value: &str, marks: &[&str]) -> (String, Vec<String>) {
    (
        value.to_string(),
        marks.iter().map(|m| m.to_string()).collect(),
    )
}

/// Ligne en gras finissant par une adresse puis une espace en gras : sans
/// barré, l'espace garde son gras et la sortie reste celle d'avant la
/// branche. Retirer le gras de l'espace laissait deux `**` ouvrants sans
/// fermant.
#[test]
fn bold_blank_after_bold_link_keeps_base_output() {
    let written = tiptap_json_to_md(&paragraph(vec![
        text("Voir ", &["bold"]),
        linked("u", &["bold"], "u"),
        text(" ", &["bold"]),
    ]))
    .unwrap();
    assert_eq!(written, "**Voir **[**u**](u)**&#x20;**\n");
    let readback = runs(&written);
    assert_eq!(readback[0], run("Voir ", &["bold"]), "{written}");
    assert_eq!(readback[1], run("u", &["bold", "link"]), "{written}");
    assert_eq!(readback[2], run(" ", &["bold"]), "{written}");
    assert_eq!(readback.len(), 3, "{written}");
}

/// Même chose quand le mot voisin est en gras et en italique.
#[test]
fn bold_blank_after_bold_italic_keeps_base_output() {
    let written = tiptap_json_to_md(&paragraph(vec![
        text("Voir le ", &["bold"]),
        text("doc", &["bold", "italic"]),
        text(" ", &["bold"]),
    ]))
    .unwrap();
    assert_eq!(written, "**Voir le *****doc*****&#x20;**\n");
    let readback = runs(&written);
    assert_eq!(readback[0], run("Voir le ", &["bold"]), "{written}");
    assert_eq!(readback[1], run("doc", &["bold", "italic"]), "{written}");
    assert_eq!(readback[2], run(" ", &["bold"]), "{written}");
    assert_eq!(readback.len(), 3, "{written}");
}

/// Blanc en gras seul ou en italique seul, sans barré dans la note : sortie
/// d'avant la branche.
#[test]
fn blank_with_bold_or_italic_only_keeps_base_output() {
    for (content, expected) in [
        (vec![text(" ", &["bold"]), plain("a")], "**&#x20;**a\n"),
        (vec![plain("mot"), text(" ", &["bold"])], "mot**&#x20;**\n"),
        (
            vec![text(" ", &["italic"]), text("fin", &["italic"])],
            "*&#x20;**fin*\n",
        ),
        (
            vec![plain("a"), text(" ", &["italic"]), plain("b")],
            "a* *b\n",
        ),
    ] {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
    }
}

/// Mot en gras barré entre un gras et une espace en gras, en fin de
/// paragraphe : « Voir le » se relit en gras, « doc » en gras barré.
#[test]
fn bold_blank_after_bold_strike_reads_back() {
    let written = tiptap_json_to_md(&paragraph(vec![
        text("Voir le ", &["bold"]),
        text("doc", &["bold", "strike"]),
        text(" ", &["bold"]),
    ]))
    .unwrap();
    assert_eq!(written, "**Voir le ****~~doc~~****&#x20;**\n");
    let readback = runs(&written);
    assert_eq!(readback[0], run("Voir le ", &["bold"]), "{written}");
    assert_eq!(readback[1], run("doc", &["bold", "strike"]), "{written}");
}

/// Barres obliques inverses doublées dans un texte simple (chemin réseau) :
/// sortie d'avant la branche, le doublement gardé ne vaut que devant `\~`.
#[test]
fn doubled_backslashes_without_tilde_keep_base_output() {
    for (value, expected) in [
        ("\\\\serveur\\partage", "\\\\serveur\\partage\n"),
        ("a\\\\b", "a\\\\b\n"),
    ] {
        let written = tiptap_json_to_md(&paragraph(vec![plain(value)])).unwrap();
        assert_eq!(written, expected, "{value}");
    }
}

/// Retouche de `State::safe` (caractère précédent pris dans le contexte) :
/// sur un texte sans barré ni « ~ », la sortie reste celle d'avant la
/// branche, y compris au début d'un texte de lien, où le `[` est du contexte.
#[test]
fn safe_without_tilde_keeps_base_output() {
    for (content, expected) in [
        (vec![linked("**x", &[], "u")], "[**x](u)\n"),
        (vec![linked("*_x_", &["italic"], "u")], "[**_x_*](u)\n"),
        (vec![linked("#x", &[], "u")], "[#x](u)\n"),
        (vec![linked("![x]", &["bold"], "u")], "[**![x]**](u)\n"),
        (vec![plain("a**b__c")], "a**b__c\n"),
    ] {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
    }
}

/// Garde de `State::safe` sur le caractère précédent pris dans le contexte :
/// elle ne vaut que pour un « ~ ». Un titre de lien (ou d'image) dans un
/// titre de niveau 3 commençant par « = », une espace ou une tabulation sort
/// comme avant la branche (attendus de 351a71aa).
#[test]
fn link_title_in_heading_keeps_base_output() {
    let heading = |inline: Value| {
        json!({
            "type": "doc",
            "content": [{ "type": "heading", "attrs": { "level": 3 }, "content": [inline] }]
        })
    };
    for (title, expected) in [("=a", "\"=a\""), (" a", "\" a\""), ("\ta", "\"\ta\"")] {
        let link = json!({
            "type": "text",
            "text": "t",
            "marks": [{ "type": "link", "attrs": { "href": "http://x\n", "title": title } }]
        });
        let written = tiptap_json_to_md(&heading(link)).unwrap();
        assert_eq!(written, format!("### [t](<http://x&#xA;> {expected})\n"));
    }
    let image = json!({
        "type": "image",
        "attrs": { "src": "http://x\n", "alt": "t", "title": "=a" }
    });
    let written = tiptap_json_to_md(&heading(image)).unwrap();
    assert_eq!(written, "### ![t](<http://x&#xA;> \"=a\")\n");
}
