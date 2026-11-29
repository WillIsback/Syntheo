//! Barré imbriqué dans le gras ou l'italique, et « ~ » dans un texte (suite
//! de l'issue 830, retours de revue). Chaque Markdown écrit est comparé à
//! l'octet près, puis relu par markdown-rs (`md_to_tiptap_json`) : le texte
//! et ses marques doivent revenir tels quels.

use super::*;
use serde_json::{Value, json};

fn text(value: &str, marks: &[&str]) -> Value {
    let marks: Vec<Value> = marks.iter().map(|m| json!({ "type": m })).collect();
    json!({ "type": "text", "text": value, "marks": marks })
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

/// Un blanc seul barré n'a rien à montrer : il s'écrit en texte simple, sans
/// son gras ni son italique. Avec ses marques, `&#x20;` collé aux `*` les
/// empêchait d'ouvrir ou de fermer, et ils restaient en clair. Un blanc sans
/// barré garde ses marques (voir strike_blank_tests).
#[test]
fn whitespace_only_text_drops_emphasis_and_strike() {
    let cases = [
        (
            vec![text(" ", &["bold", "strike"]), plain("a")],
            "&#x20;a\n",
            vec![run(" a", &[])],
        ),
        (
            vec![plain("mot"), text(" ", &["italic", "strike"])],
            "mot&#x20;\n",
            vec![run("mot ", &[])],
        ),
        (
            vec![text(" ", &["italic", "strike"]), text("fin", &["italic"])],
            "&#x20;*fin*\n",
            vec![run(" ", &[]), run("fin", &["italic"])],
        ),
    ];
    for (content, expected, readback) in cases {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
        assert_eq!(runs(&written), readback, "{written}");
    }
}

/// Phrase en italique et barrée finissant par un lien puis un point : le
/// gras et l'italique (marques extérieures dans l'éditeur) sont fusionnés
/// avec leurs voisins, puis les barrés qu'ils contiennent. Une espace en gras
/// seul entre deux barrés garde son gras et rejoint le même gras.
#[test]
fn struck_link_then_dot_inside_emphasis_write_one_span() {
    let link = |marks: &[&str]| {
        let mut node = text("doc", marks);
        node["marks"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "type": "link", "attrs": { "href": "u" } }));
        node
    };
    let written = tiptap_json_to_md(&paragraph(vec![
        link(&["italic", "strike"]),
        text(".", &["italic", "strike"]),
    ]))
    .unwrap();
    assert_eq!(written, "*~~[doc](u).~~*\n");
    assert_eq!(
        runs(&written),
        vec![
            run("doc", &["italic", "link", "strike"]),
            run(".", &["italic", "strike"])
        ]
    );

    let written = tiptap_json_to_md(&paragraph(vec![
        text("Voir", &["bold", "strike"]),
        text(" ", &["bold"]),
        link(&["bold", "strike"]),
        text(".", &["bold", "strike"]),
    ]))
    .unwrap();
    assert_eq!(written, "**~~Voir~~ ~~[doc](u).~~**\n");
    assert_eq!(
        runs(&written),
        vec![
            run("Voir", &["bold", "strike"]),
            run(" ", &["bold"]),
            run("doc", &["bold", "link", "strike"]),
            run(".", &["bold", "strike"])
        ]
    );
}

/// Chaque « ~ » d'une suite de deux ou plus est échappé : un « ~ » laissé
/// seul pourrait former un barré à un seul « ~ » avec un autre. Le « ~ »
/// final de « b~ », collé derrière un mot après la suite, l'est aussi.
#[test]
fn every_tilde_of_a_run_is_escaped() {
    for (content, expected, readback) in [
        (
            vec![plain("x ~~b~")],
            "x \\~\\~b\\~\n",
            vec![run("x ~~b~", &[])],
        ),
        (vec![plain("~~b~")], "\\~\\~b\\~\n", vec![run("~~b~", &[])]),
        (
            vec![plain("~~~~~ a ~")],
            "\\~\\~\\~\\~\\~ a ~\n",
            vec![run("~~~~~ a ~", &[])],
        ),
    ] {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
        assert_eq!(runs(&written), readback, "{written}");
    }
}

/// Un « ~ » isolé suivi plus loin d'une suite collée à un mot : le premier
/// « ~ » de la suite est échappé aussi, comme tout « ~ » collé derrière un
/// mot après un autre « ~ ». Laissé tel quel, il fermait un barré à un seul
/// « ~ » ouvert par le « ~ » isolé (« Env. ~3 h, voir A~\~B » relu avec
/// « 3 h, voir A » barré), même dans une note sans barré.
#[test]
fn tilde_run_glued_to_a_word_after_a_lone_tilde_is_escaped() {
    for (value, expected) in [
        ("Env. ~3 h, voir A~~B", "Env. ~3 h, voir A\\~\\~B\n"),
        (
            "Durée ~2 h (estimation~~)",
            "Durée ~2 h (estimation\\~\\~)\n",
        ),
        ("x~y~~", "x~y\\~\\~\n"),
        ("a~ b~~c d~~e", "a~ b\\~\\~c d\\~\\~e\n"),
        // Un « ~ » en début de ligne était déjà échappé.
        ("~a b~~c d~~e", "\\~a b\\~\\~c d\\~\\~e\n"),
        // Un « ~ » qui ne suit pas un mot reste tel quel.
        ("Env. ~3 h, ~10 min", "Env. ~3 h, ~10 min\n"),
    ] {
        let written = tiptap_json_to_md(&paragraph(vec![plain(value)])).unwrap();
        assert_eq!(runs(&written), vec![run(value, &[])], "{written}");
        assert_eq!(written, expected);
    }
}

/// Le premier « ~ » n'est pas échappé contre un `*` ouvrant : la barre
/// oblique, ponctuation, empêcherait l'italique collé à un mot de s'ouvrir.
#[test]
fn tilde_run_inside_emphasis_glued_to_a_word() {
    for (content, expected, readback) in [
        (
            vec![plain("a"), text("~~", &["italic"])],
            "a*~\\~*\n",
            vec![run("a", &[]), run("~~", &["italic"])],
        ),
        (
            vec![plain("a"), text("x~~", &["italic"]), plain("b")],
            "a*x~\\~*b\n",
            vec![run("a", &[]), run("x~~", &["italic"]), run("b", &[])],
        ),
        // Un « ~ » plus tôt dans la ligne n'y change rien : le mot vu devant
        // le premier « ~ » est hors du texte, derrière le `*`.
        (
            vec![plain("x ~ a"), text("~~", &["italic"])],
            "x ~ a*~\\~*\n",
            vec![run("x ~ a", &[]), run("~~", &["italic"])],
        ),
    ] {
        let written = tiptap_json_to_md(&paragraph(content)).unwrap();
        assert_eq!(written, expected);
        assert_eq!(runs(&written), readback, "{written}");
    }
}

/// Une barre oblique inverse devant un « ~ » échappé reste doublée :
/// `unescape_markdown` ne doit pas ramener `\\` à `\`, sinon elle échappe
/// la barre qui protège le « ~ ».
#[test]
fn backslash_before_escaped_tilde_survives_unescape() {
    for (marks, expected) in [
        (&["strike"][..], "~~\\\\\\~~~\n"),
        (&["bold", "strike"][..], "**~~\\\\\\~~~**\n"),
    ] {
        let written = tiptap_json_to_md(&paragraph(vec![text("\\~", marks)])).unwrap();
        assert_eq!(written, expected);
        assert_eq!(runs(&written), vec![run("\\~", marks)], "{written}");
    }
}

/// « ~ » de bord d'un barré séparé du marqueur par une espace : l'espace
/// sort des marqueurs, le « ~ » les touche alors et doit être échappé.
#[test]
fn edge_tilde_behind_a_space_is_escaped() {
    for (value, expected, inside) in [
        (".~ ", "x ~~.\\~~~  y\n", ".~"),
        (" ~.", "x  ~~\\~.~~ y\n", "~."),
    ] {
        let written = tiptap_json_to_md(&paragraph(vec![
            plain("x "),
            text(value, &["strike"]),
            plain(" y"),
        ]))
        .unwrap();
        assert_eq!(written, expected);
        let readback = runs(&written);
        assert!(
            readback.contains(&run(inside, &["strike"])),
            "{written} {readback:?}"
        );
    }
}

/// « ~~ » au début d'un texte de lien : le `[` qui précède n'est pas réécrit
/// par `safe`, il ne dispense donc pas d'échapper le premier « ~ ».
#[test]
fn tilde_run_at_link_text_start_is_escaped() {
    let mut node = text("~~.~", &["italic", "strike"]);
    node["marks"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "type": "link", "attrs": { "href": "u" } }));
    let written = tiptap_json_to_md(&paragraph(vec![node])).unwrap();
    assert_eq!(written, "*~~[\\~\\~.~](u)~~*\n");
    assert_eq!(
        runs(&written),
        vec![run("~~.~", &["italic", "link", "strike"])]
    );
}

/// Pont « barré · blanc · barré » sous un italique, puis sous un gras et un
/// italique : un seul italique (ou gras italique) autour des deux barrés.
#[test]
fn blank_between_strikes_bridges_under_italic_and_bold_italic() {
    for (marks, expected) in [
        (&["italic"][..], "*~~Voir~~ ~~doc~~*\n"),
        (&["bold", "italic"][..], "***~~Voir~~ ~~doc~~***\n"),
    ] {
        let struck: Vec<&str> = marks.iter().copied().chain(["strike"]).collect();
        let written = tiptap_json_to_md(&paragraph(vec![
            text("Voir", &struck),
            text(" ", marks),
            text("doc", &struck),
        ]))
        .unwrap();
        assert_eq!(written, expected);
        assert_eq!(
            runs(&written),
            vec![run("Voir", &struck), run(" ", marks), run("doc", &struck)],
            "{written}"
        );
    }
}
