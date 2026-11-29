// « Copier » riche et mesure de la bêta (issue 807) : une image collée en HTML
// compte pour son seul texte alternatif, comme `![alt](…)` en Markdown ; une
// mention compte pour son libellé des deux côtés ; une vidéo (`<Clip />`) ne
// compte pour rien. Le cas est partagé avec le test TypeScript
// `note-clipboard-measure.test.ts`.

use super::*;

const CASE: &str = include_str!("../../../apps/desktop/src/session/clipboard-measure-case.json");

fn case(key: &str) -> String {
    let value: serde_json::Value = serde_json::from_str(CASE).unwrap();
    value[key].as_str().unwrap().to_owned()
}

fn measure_html(generated: &str, html: &str) -> Report {
    measure(
        generated,
        Format::Markdown,
        html,
        Format::Html,
        &Dictionary::default(),
    )
    .unwrap()
}

#[test]
fn a_copied_summary_with_an_image_has_no_rework() {
    let generated = case("markdown");
    for key in ["html", "pasted"] {
        let report = measure_html(&generated, &case(key));
        assert!(report.aligned, "{key}");
        assert_eq!(report.total.added, 0, "{key}");
        assert_eq!(report.total.deleted, 0, "{key}");
        assert_eq!(report.total.replaced_content, 0, "{key}");
        assert_eq!(report.total.replaced_lexical, 0, "{key}");
    }
}

#[test]
fn an_html_image_counts_as_its_alt_text() {
    let without_image = case("markdown").replace(
        "![Schéma de l'architecture cible]( \"char-editor-width=80\")\n\n",
        "",
    );
    let with_alt = measure_html(&case("markdown"), &case("pasted")).total;
    let without = measure_html(&without_image, &case("pasted")).total;
    // « Schéma de l'architecture cible » : cinq mots et signes de plus.
    assert!(with_alt.generated > without.generated);
    assert_eq!(without.added, with_alt.generated - without.generated);

    let blocks = |html: &str| -> Vec<String> {
        normalize::blocks(html, Format::Html)
            .into_iter()
            .map(|block| block.text)
            .collect()
    };
    assert_eq!(
        blocks("<p>Voir <img alt=\"le &lt;plan&gt;\" src=\"data:image/png;base64,AA==\">.</p>"),
        vec!["Voir le <plan>."]
    );
    assert_eq!(
        blocks("<p>Sans <img src=\"x.png\">texte</p>"),
        vec!["Sans texte"]
    );
    assert_eq!(
        blocks("<table><tr><td><img alt='Logo'/> Acme</td></tr></table>"),
        vec!["Logo Acme"]
    );
}

#[test]
fn a_mention_counts_as_its_label_in_markdown() {
    let generated = "## Suivi\n\nVoir <mention data-id=\"p1\" data-type=\"person\" \
        data-label=\"Alice Martin\"></mention> demain.";
    let report = measure_html(generated, "<h2>Suivi</h2><p>Voir Alice Martin demain.</p>");
    assert!(report.aligned);
    assert_eq!(report.total.generated, 5);
    assert_eq!(report.total.added, 0);
    assert_eq!(report.total.deleted, 0);
    // L'éditeur colle une mention avec son libellé (`span.mention`).
    let editor = "<h2>Suivi</h2><p>Voir <span class=\"mention\" data-mention=\"true\" \
        data-label=\"Alice Martin\">Alice Martin</span> demain.</p>";
    assert_eq!(measure_html(generated, editor).total.added, 0);
    let texts = |markdown: &str| -> Vec<String> {
        normalize::blocks(markdown, Format::Markdown)
            .into_iter()
            .map(|block| block.text)
            .collect()
    };
    assert_eq!(
        texts("<MENTION data-label='Léa'></MENTION> et <mention data-id=\"x\"></mention>fin"),
        vec!["Léa et fin"]
    );
}

#[test]
fn a_clip_counts_for_nothing_on_either_side() {
    let generated = "## Suivi\n\nAvant.\n\n<Clip src=\"clips/demo.mp4\" />\n\nAprès.";
    let report = measure_html(generated, "<h2>Suivi</h2><p>Avant.</p><p>Après.</p>");
    assert!(report.aligned);
    assert_eq!(report.total.generated, 3);
    assert_eq!(report.total.added, 0);
    assert_eq!(report.total.deleted, 0);
}
