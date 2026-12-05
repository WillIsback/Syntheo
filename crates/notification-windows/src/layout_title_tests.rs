//! Issue 809 : le titre « Êtes-vous en réunion ? » s'affichait tronqué à côté
//! des boutons « Non » et « Oui ».

use super::*;
use std::time::Duration;

/// Titres réels de l'invite, définis côté interface (non importables ici) :
/// `apps/desktop/src/stt/detect-events-helpers.ts`
/// (`getMicDetectedNotificationTitle`, msgid anglais) et
/// `apps/desktop/src/i18n/locales/fr/messages.po` (msgstr français). Les
/// libellés des boutons viennent de `apps/desktop/src/stt/detect-events.ts`.
pub(crate) const MEETING_TITLES: [&str; 2] = ["Êtes-vous en réunion ?", "Are you in a meeting?"];

/// Largeur du titre mesurée par la QA sous Windows (GDI, police et taille du
/// titre de `render.rs`), en pixels logiques, dans l'ordre de
/// [`MEETING_TITLES`]. Mesure corrigée à la contre-passe de l'alpha 0.8.4-2 :
/// les 187 px relevés sur la 0.8.4-1 venaient d'un script lu en ANSI.
const QA_TITLE_WIDTHS: [i32; 2] = [162, 155];

/// Marge exigée au-dessus de la mesure : 10 %, arrondie au pixel supérieur.
/// La police de repli Segoe UI (Windows 10) n'a pas la même chasse.
fn required_width(measured: i32) -> i32 {
    (measured * 11 + 9) / 10
}

pub(crate) fn meeting_question(title: &str) -> Notification {
    Notification::builder()
        .title(title)
        .message("")
        .timeout(Duration::from_secs(15))
        .action_label("Oui")
        .secondary_action_label("Non")
        .build()
}

#[test]
fn paired_title_fits_the_measured_titles_with_margin() {
    for (title, measured) in MEETING_TITLES.into_iter().zip(QA_TITLE_WIDTHS) {
        let notification = meeting_question(title);
        for dpi in [96, 144, 192] {
            let layout = NotificationLayout::compact(&notification).at_dpi(dpi);
            let required = layout.scale(required_width(measured));
            assert!(
                layout.title.width >= required,
                "{title} à {dpi} ppp : {} px disponibles, {required} px exigés",
                layout.title.width
            );
        }
    }
}

#[test]
fn paired_card_keeps_buttons_strip_and_gauge_inside() {
    let notification = meeting_question(MEETING_TITLES[0]);
    for dpi in [96, 144, 192] {
        let layout = NotificationLayout::compact(&notification).at_dpi(dpi);
        let card = Rect {
            x: 0,
            y: 0,
            width: layout.width,
            height: layout.height,
        };
        let inside = |rect: Rect| {
            rect.x >= 0
                && rect.y >= 0
                && rect.right() <= card.right()
                && rect.bottom() <= card.bottom()
        };
        let yes = layout.action.unwrap();
        let no = layout.secondary_action.unwrap();
        let gauge = layout.progress.unwrap();
        let strip = Rect {
            x: no.right(),
            width: yes.x - no.right(),
            ..yes
        };
        for rect in [layout.title, layout.message, no, strip, yes, gauge] {
            assert!(inside(rect), "{rect:?} hors de la carte à {dpi} ppp");
        }
        assert!(strip.width > 0, "{dpi} ppp");
        assert!(layout.title.right() < no.x, "{dpi} ppp");
        assert_eq!(
            layout.width - yes.right(),
            layout.scale(COMPACT_PADDING),
            "{dpi} ppp"
        );
        // Jauge pleine largeur entre les deux marges, sous les boutons.
        assert_eq!(gauge.x, layout.scale(COMPACT_PADDING), "{dpi} ppp");
        assert_eq!(layout.width - gauge.right(), gauge.x, "{dpi} ppp");
        assert!(gauge.y >= yes.bottom(), "{dpi} ppp");
    }
}

#[test]
fn only_the_paired_card_is_wider() {
    let mut single = meeting_question(MEETING_TITLES[0]);
    single.secondary_action_label = None;
    let mut with_options = meeting_question(MEETING_TITLES[0]);
    with_options.options = Some(vec!["Note A".to_string()]);
    let mut blank_secondary = meeting_question(MEETING_TITLES[0]);
    blank_secondary.secondary_action_label = Some("  ".to_string());
    for notification in [single, with_options, blank_secondary] {
        assert_eq!(
            NotificationLayout::compact(&notification).width,
            NOTIFICATION_WIDTH
        );
    }
    assert_eq!(
        NotificationLayout::expanded(&meeting_question(MEETING_TITLES[0])).width,
        NOTIFICATION_WIDTH
    );
}
