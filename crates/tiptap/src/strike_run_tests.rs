//! Longues suites de « ~ » dans un texte simple (suite de l'issue 830) :
//! tous les « ~ » d'une suite, à partir du deuxième, sont échappés, quelle
//! que soit sa longueur. Au-delà de cinq, un « ~ » du milieu restait tel
//! quel ; entouré de ponctuation, il s'appariait avec un autre en barré à un
//! seul « ~ » à la relecture.

use super::*;
use serde_json::{Value, json};

fn paragraph(value: &str) -> Value {
    json!({
        "type": "doc",
        "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": value }] }]
    })
}

/// Vrai si le Markdown relu porte une marque `strike` quelque part.
fn reads_back_struck(md: &str) -> bool {
    md_to_tiptap_json(md)
        .unwrap()
        .to_string()
        .contains("\"strike\"")
}

#[test]
fn long_tilde_runs_escape_every_tilde_after_the_first() {
    let escaped = |n: usize| "\\~".repeat(n);
    for (value, expected) in [
        ("~~~~~~".to_string(), format!("{}\n", escaped(6))),
        ("~".repeat(12), format!("{}\n", escaped(12))),
        (
            "~~~~~~ Titre ~~~~~~".to_string(),
            format!("{} Titre {}\n", escaped(6), escaped(6)),
        ),
        (
            "Durée ~3 h, puis ~~~~~~~~".to_string(),
            format!("Durée ~3 h, puis {}\n", escaped(8)),
        ),
    ] {
        let written = tiptap_json_to_md(&paragraph(&value)).unwrap();
        assert_eq!(written, expected, "{value}");
        assert!(!reads_back_struck(&written), "{written}");
        // Le texte revient tel quel.
        let back = md_to_tiptap_json(&written).unwrap();
        assert_eq!(back["content"][0]["content"][0]["text"], value.as_str());
    }
}

/// Suites de deux à cinq « ~ » : sortie inchangée (celle de 724c1c4e), le
/// premier « ~ » gardant ses règles (tel quel collé derrière un mot).
#[test]
fn short_tilde_runs_keep_previous_output() {
    for (value, expected) in [
        ("a ~~ b", "a \\~\\~ b\n"),
        ("x~~~y", "x~\\~\\~y\n"),
        ("~~~~", "\\~\\~\\~\\~\n"),
        ("(~~~~~)", "(\\~\\~\\~\\~\\~)\n"),
        ("env. ~10 min", "env. ~10 min\n"),
    ] {
        let written = tiptap_json_to_md(&paragraph(value)).unwrap();
        assert_eq!(written, expected, "{value}");
        assert!(!reads_back_struck(&written), "{written}");
    }
}
