//! Feuille de style des notifications (issue 809) : le bouton « Oui » garde
//! son fond vert sous un thème GTK clair, dont le dégradé de bouton
//! recouvrait sinon la couleur de fond et laissait un texte clair illisible.

use super::NOTIFICATION_CSS;

/// Chaque règle du bouton principal (repos, survol, appui, thème sombre)
/// retire l'image de fond du thème.
#[test]
fn primary_action_rules_drop_the_theme_background_image() {
    let mut rules = 0;
    for block in NOTIFICATION_CSS.split('}') {
        let Some((selectors, body)) = block.split_once('{') else {
            continue;
        };
        if selectors.contains("primary-action-button") {
            rules += 1;
            assert!(
                body.contains("background-image: none;"),
                "règle sans background-image: none : {}",
                selectors.trim()
            );
        }
    }
    assert_eq!(rules, 4, "règles du bouton principal");
}
