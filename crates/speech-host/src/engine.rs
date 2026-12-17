//! Version du moteur de transcription (issue 913) : ce qui change vraiment
//! les performances mesurées à la mise en service (moteur d'inférence,
//! ONNX Runtime, modèles), et pas l'empreinte du binaire du compagnon, qui
//! change à chaque version de l'application. Le contrôle d'intégrité du
//! compagnon avant chaque lancement est à part et reste inchangé.

/// Moteur d'inférence du compagnon : versions de `parakeet-rs`, `ort` et
/// `ort-sys` (qui fixe les binaires d'ONNX Runtime) de `apps/speech/Cargo.lock`,
/// vérifiées par un test. `rev` : à augmenter à la main quand le traitement
/// du compagnon change sans changement de ces dépendances (fils, lots…).
pub const ENGINE_VERSION: &str = "rev 1; parakeet-rs 0.4.4; ort 2.0.0-rc.15; ort-sys 2.0.0-rc.15";

/// Empreinte d'une version du moteur (60 bits).
pub fn fingerprint(version: &str) -> u64 {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(version.as_bytes());
    digest[..8]
        .iter()
        .fold(0u64, |acc, byte| (acc << 8) | u64::from(*byte))
        >> 4
}

/// Clé de la mise en service enregistrée : version du moteur et liste des
/// modèles compilée. Un autre moteur ou d'autres modèles se remesurent.
pub fn module_key(version: &str) -> u64 {
    fingerprint(version) ^ crate::models::fingerprint()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEECH_LOCK: &str = include_str!("../../../apps/speech/Cargo.lock");

    fn locked_version(name: &str) -> Option<&'static str> {
        let mut lines = SPEECH_LOCK.lines();
        while let Some(line) = lines.next() {
            if line == format!("name = \"{name}\"") {
                return lines
                    .next()?
                    .strip_prefix("version = \"")?
                    .strip_suffix('"');
            }
        }
        None
    }

    // Une mise à jour du moteur d'inférence sans changer ENGINE_VERSION
    // garderait une mise en service mesurée avec l'ancien moteur.
    #[test]
    fn engine_version_matches_the_locked_inference_crates() {
        let pinned: Vec<(&str, &str)> = ENGINE_VERSION
            .split("; ")
            .filter_map(|part| part.split_once(' '))
            .filter(|(name, _)| *name != "rev")
            .collect();
        let names: Vec<&str> = pinned.iter().map(|(name, _)| *name).collect();
        assert_eq!(names, ["parakeet-rs", "ort", "ort-sys"]);
        for (name, version) in pinned {
            assert_eq!(locked_version(name), Some(version), "{name}");
        }
    }

    #[test]
    fn another_engine_has_another_key() {
        assert_eq!(module_key(ENGINE_VERSION), module_key(ENGINE_VERSION));
        assert_ne!(module_key(ENGINE_VERSION), module_key("rev 2"));
        assert!(fingerprint(ENGINE_VERSION) < 1 << 60);
    }
}
