//! Texte barré dans le Markdown écrit par `tiptap_json_to_md` (issue 830) :
//! la marque `strike` s'écrit `~~texte~~` et se relit en marque `strike`.

use super::*;

fn text(value: &str, marks: serde_json::Value) -> serde_json::Value {
    serde_json::json!({ "type": "text", "text": value, "marks": marks })
}

fn paragraph_doc(content: Vec<serde_json::Value>) -> serde_json::Value {
    serde_json::json!({
        "type": "doc",
        "content": [{ "type": "paragraph", "content": content }]
    })
}

/// Le paragraphe de l'issue 830 : le sérialiseur renvoyait l'erreur
/// « Unexpected node type `Delete` ».
#[test]
fn strike_mark_writes_double_tilde() {
    let json = paragraph_doc(vec![
        serde_json::json!({ "type": "text", "text": "Point " }),
        text("abandonné", serde_json::json!([{ "type": "strike" }])),
        serde_json::json!({ "type": "text", "text": " maintenu" }),
    ]);
    assert_eq!(
        tiptap_json_to_md(&json).unwrap(),
        "Point ~~abandonné~~ maintenu\n"
    );
}

#[test]
fn strike_combines_with_bold_italic_and_link() {
    let json = paragraph_doc(vec![
        text(
            "gras",
            serde_json::json!([{ "type": "bold" }, { "type": "strike" }]),
        ),
        serde_json::json!({ "type": "text", "text": " " }),
        text(
            "italique",
            serde_json::json!([{ "type": "italic" }, { "type": "strike" }]),
        ),
        serde_json::json!({ "type": "text", "text": " " }),
        text(
            "lien",
            serde_json::json!([
                { "type": "link", "attrs": { "href": "https://example.org" } },
                { "type": "strike" }
            ]),
        ),
    ]);
    assert_eq!(
        tiptap_json_to_md(&json).unwrap(),
        "**~~gras~~** *~~italique~~* [~~lien~~](https://example.org)\n"
    );
}

/// Marques triées par type, pour comparer deux JSON sans tenir compte de
/// l'ordre des marques.
fn sorted_marks(mut json: serde_json::Value) -> serde_json::Value {
    if let Some(marks) = json.get_mut("marks").and_then(|m| m.as_array_mut()) {
        marks.sort_by_key(|m| m["type"].as_str().unwrap_or_default().to_string());
    }
    if let Some(content) = json.get_mut("content").and_then(|c| c.as_array_mut()) {
        for child in content.iter_mut() {
            *child = sorted_marks(child.take());
        }
    }
    json
}

/// Aller-retour Markdown → JSON → Markdown → JSON : le texte barré revient en
/// marque `strike`, seul ou combiné au gras, à l'italique et à un lien.
#[test]
fn strike_round_trips_through_json() {
    let cases = [
        "Point ~~abandonné~~ maintenu",
        "Point **~~gras barré~~** maintenu",
        "Point *~~italique barré~~* maintenu",
        "Voir [~~ancien lien~~](https://example.org) ici",
    ];
    for md in cases {
        let json = md_to_tiptap_json(md).unwrap();
        let struck = json["content"][0]["content"]
            .as_array()
            .unwrap()
            .iter()
            .any(|node| {
                node["marks"]
                    .as_array()
                    .is_some_and(|marks| marks.iter().any(|m| m["type"] == "strike"))
            });
        assert!(struck, "marque strike absente : {md} -> {json}");
        // L'ordre des marques s'inverse à chaque passage (« **~~a~~** » relu
        // puis écrit « ~~**a**~~ », comme gras et italique avant l'issue 830) :
        // le Markdown écrit doit se relire avec les mêmes marques.
        let written = tiptap_json_to_md(&json).unwrap();
        assert!(written.contains("~~"), "{md} -> {written}");
        assert_eq!(
            sorted_marks(md_to_tiptap_json(&written).unwrap()),
            sorted_marks(json),
            "{md} -> {written}"
        );
    }
    let json = md_to_tiptap_json(cases[0]).unwrap();
    assert_eq!(tiptap_json_to_md(&json).unwrap(), format!("{}\n", cases[0]));
}

/// Un nœud que le sérialiseur ne connaît pas (tableau) le fait échouer, comme
/// le code d'origine : depuis une note, `to_ast` l'a déjà écarté, et un repli
/// sur son texte collait les cellules sans séparateur.
#[test]
fn unknown_node_is_an_error() {
    use markdown::mdast;
    let cell = |value: &str| {
        mdast::Node::TableCell(mdast::TableCell {
            children: vec![mdast::Node::Text(mdast::Text {
                value: value.to_string(),
                position: None,
            })],
            position: None,
        })
    };
    let paragraph = |value: &str| {
        mdast::Node::Paragraph(mdast::Paragraph {
            children: vec![mdast::Node::Text(mdast::Text {
                value: value.to_string(),
                position: None,
            })],
            position: None,
        })
    };
    let root = mdast::Node::Root(mdast::Root {
        children: vec![
            paragraph("Avant"),
            mdast::Node::Table(mdast::Table {
                align: vec![],
                children: vec![mdast::Node::TableRow(mdast::TableRow {
                    children: vec![cell("Cellule")],
                    position: None,
                })],
                position: None,
            }),
            paragraph("Après"),
        ],
        position: None,
    });
    let error = mdast_to_markdown(&root).unwrap_err();
    assert!(error.contains("Unexpected node type"), "{error}");
}

/// Nœuds texte du premier paragraphe, marques triées par type.
fn first_paragraph(md: &str) -> Vec<serde_json::Value> {
    let json = sorted_marks(md_to_tiptap_json(md).unwrap());
    json["content"][0]["content"].as_array().unwrap().clone()
}

/// Un lien au milieu d'un passage gras ne lie que son propre texte : les mots
/// voisins gardent le seul gras (issue 830, revue).
#[test]
fn link_inside_bold_span_links_only_its_text() {
    assert_eq!(
        first_paragraph("**voir [doc](https://a.org) maintenant**"),
        vec![
            text("voir ", serde_json::json!([{ "type": "bold" }])),
            text(
                "doc",
                serde_json::json!([
                    { "type": "bold" },
                    { "type": "link", "attrs": { "href": "https://a.org" } }
                ]),
            ),
            text(" maintenant", serde_json::json!([{ "type": "bold" }])),
        ]
    );
}

/// Deux liens dans un même passage gras : chaque nœud porte au plus une marque
/// `link` (TipTap l'exclut d'elle-même), et l'écriture se relit avec chaque
/// lien sur son propre texte.
#[test]
fn two_links_inside_bold_span_stay_separate() {
    let md = "**[a](https://a.org) et [b](https://b.org)**";
    let nodes = first_paragraph(md);
    assert_eq!(
        nodes,
        vec![
            text(
                "a",
                serde_json::json!([
                    { "type": "bold" },
                    { "type": "link", "attrs": { "href": "https://a.org" } }
                ]),
            ),
            text(" et ", serde_json::json!([{ "type": "bold" }])),
            text(
                "b",
                serde_json::json!([
                    { "type": "bold" },
                    { "type": "link", "attrs": { "href": "https://b.org" } }
                ]),
            ),
        ]
    );
    let written = tiptap_json_to_md(&md_to_tiptap_json(md).unwrap()).unwrap();
    // Le milieu s'écrit « ** et ** » (gras bordé d'espaces) et se relit en
    // texte simple : limite du gras, antérieure à l'issue 830.
    let reread = first_paragraph(&written);
    assert_eq!(reread[0], nodes[0], "{written}");
    assert_eq!(reread[2], nodes[2], "{written}");
}

/// Un passage gras dans un lien ne met en gras que son propre texte.
#[test]
fn bold_inside_link_stays_on_its_text() {
    let link = serde_json::json!({ "type": "link", "attrs": { "href": "https://a.org" } });
    assert_eq!(
        first_paragraph("[voir **gras** ici](https://a.org)"),
        vec![
            text("voir ", serde_json::json!([link])),
            text("gras", serde_json::json!([{ "type": "bold" }, link])),
            text(" ici", serde_json::json!([link])),
        ]
    );
}

/// Une sélection barrée qui commence ou finit par une espace : l'espace sort
/// des `~~`, sinon « ~~ abandonné ~~ » se relit en tildes littéraux.
#[test]
fn strike_moves_edge_spaces_outside_markers() {
    let json = paragraph_doc(vec![
        serde_json::json!({ "type": "text", "text": "Point" }),
        text(" abandonné ", serde_json::json!([{ "type": "strike" }])),
        serde_json::json!({ "type": "text", "text": "x" }),
    ]);
    let written = tiptap_json_to_md(&json).unwrap();
    assert_eq!(written, "Point ~~abandonné~~ x\n");
    assert_eq!(
        first_paragraph(&written),
        vec![
            serde_json::json!({ "type": "text", "text": "Point " }),
            text("abandonné", serde_json::json!([{ "type": "strike" }])),
            serde_json::json!({ "type": "text", "text": " x" }),
        ]
    );
}
