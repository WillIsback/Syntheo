//! Issue 809 : largeur réelle du titre de l'invite « Êtes-vous en réunion ? »,
//! mesurée par GDI avec la police du rendu, face au rectangle de titre de la
//! disposition à deux boutons. Ne tourne que sous Windows.

use super::*;
use crate::layout::title_tests::{MEETING_TITLES, meeting_question};
use windows::Win32::Graphics::Gdi::DT_CALCRECT;

/// Largeur en pixels physiques de `label` dessiné avec `font`, mesurée avec
/// les drapeaux du titre dans [`draw_content`] (sans l'ellipse).
fn measured_width(font: HFONT, label: &str) -> i32 {
    let mut wide: Vec<u16> = label.encode_utf16().collect();
    let mut bounds = RECT::default();
    unsafe {
        let dc = CreateCompatibleDC(None);
        let previous = SelectObject(dc, font.into());
        let _ = DrawTextW(
            dc,
            &mut wide,
            &mut bounds,
            DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_CALCRECT,
        );
        let _ = SelectObject(dc, previous);
        let _ = DeleteDC(dc);
        let _ = DeleteObject(font.into());
    }
    bounds.right - bounds.left
}

#[test]
fn meeting_title_fits_its_rect_with_the_real_font() {
    for title in MEETING_TITLES {
        let notification = meeting_question(title);
        for dpi in [96, 144, 192] {
            let layout = NotificationLayout::compact(&notification).at_dpi(dpi);
            // Police du rendu (Segoe UI Variable Text si installée), puis la
            // police de repli Segoe UI, pour couvrir Windows 10 et 11.
            let fonts = [
                ("rendu", create_font(TITLE_FONT_SIZE, FW_SEMIBOLD, dpi)),
                (
                    "Segoe UI",
                    create_font_face(w!("Segoe UI"), TITLE_FONT_SIZE, FW_SEMIBOLD, dpi),
                ),
            ];
            for (face, font) in fonts {
                let width = measured_width(font, title);
                assert!(width > 0, "{title} ({face}, {dpi} ppp) : mesure nulle");
                assert!(
                    width <= layout.title.width,
                    "{title} ({face}, {dpi} ppp) : {width} px pour {} px disponibles",
                    layout.title.width
                );
            }
        }
    }
}
