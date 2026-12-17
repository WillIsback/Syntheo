//! Enregistrement du protocole `syntheo://` au lancement (issue 947).
//!
//! Le `.msi` l'enregistre déjà pour toute la machine (clé
//! `HKLM\Software\Classes\syntheo` du modèle WiX de Tauri), et cette clé est
//! retirée avec le paquet. `register_all()` écrirait en plus
//! `HKCU\Software\Classes\syntheo` dans chaque profil, qu'une désinstallation
//! par machine ne peut pas nettoyer et qui pointerait ensuite vers un
//! `syntheo.exe` supprimé. Un lien ouvre l'application par ses arguments
//! (`"syntheo.exe" "%1"`), sans dépendre de cet enregistrement.
//!
//! L'installeur `.exe` (par utilisateur) et Linux gardent l'enregistrement au
//! lancement.

use tauri::utils::config::BundleType;

pub(crate) fn registers_at_runtime(bundle: Option<BundleType>) -> bool {
    !matches!(bundle, Some(BundleType::Msi))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_msi_leaves_the_protocol_to_its_machine_wide_key() {
        assert!(!registers_at_runtime(Some(BundleType::Msi)));
    }

    #[test]
    fn other_installs_still_register_at_launch() {
        for bundle in [
            Some(BundleType::Nsis),
            Some(BundleType::AppImage),
            Some(BundleType::Deb),
            None,
        ] {
            assert!(registers_at_runtime(bundle.clone()), "{bundle:?}");
        }
    }
}
