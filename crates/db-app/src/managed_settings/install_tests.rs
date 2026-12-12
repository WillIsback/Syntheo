//! Dépôt de la politique machine par l'installeur (issue 915), avec un
//! dossier injecté et des droits simulés.

use super::install::*;
use std::path::{Path, PathBuf};

const VALID: &str = r#"{"schema_version":1,"settings":{"cloud_sync_enabled":false}}"#;
const STAMP: &str = "20261212-101500";

fn trusted(path: &Path) -> std::io::Result<bool> {
    // Dossier « à nous » dans les tests : tout dossier sans marque.
    let meta = std::fs::symlink_metadata(path)?;
    Ok(!meta.file_type().is_symlink() && meta.is_dir() && !path.join("UTILISATEUR").exists())
}

fn create(path: &Path) -> std::io::Result<()> {
    std::fs::create_dir(path)
}

const OPS: DirOps = DirOps {
    create,
    secure_if_trusted: trusted,
    is_trusted: trusted,
};

struct Setup {
    root: tempfile::TempDir,
    dir: PathBuf,
}

impl Setup {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("Syntheo");
        Self { root, dir }
    }

    fn source(&self, content: &str) -> PathBuf {
        let path = self.root.path().join("partage-managed_settings.json");
        std::fs::write(&path, content).unwrap();
        path
    }

    fn policy(&self) -> PathBuf {
        self.dir.join("managed_settings.json")
    }

    fn aside(&self) -> PathBuf {
        self.root.path().join(format!("Syntheo.untrusted-{STAMP}"))
    }
}

#[test]
fn installs_a_valid_policy_in_a_new_folder() {
    let s = Setup::new();
    let source = s.source(VALID);

    let outcome = install_into(&s.dir, Some(&source), STAMP, &OPS).unwrap();

    assert_eq!(std::fs::read_to_string(s.policy()).unwrap(), VALID);
    assert_eq!(outcome.folder, FolderOutcome::Created);
    assert!(outcome.policy_written);
}

#[test]
fn creates_the_folder_even_without_a_policy() {
    let s = Setup::new();

    let outcome = install_into(&s.dir, None, STAMP, &OPS).unwrap();

    assert!(s.dir.is_dir());
    assert!(!s.policy().exists());
    assert!(!outcome.policy_written);
}

#[test]
fn an_invalid_policy_fails_and_writes_nothing() {
    let s = Setup::new();
    let source = s.source(r#"{"schema_version":2,"settings":{}}"#);

    let error = install_into(&s.dir, Some(&source), STAMP, &OPS).unwrap_err();

    assert!(error.contains("invalid"), "{error}");
    assert!(!s.dir.exists(), "rien n'est créé avant la validation");
}

#[test]
fn an_unreadable_source_suggests_the_machine_account() {
    let s = Setup::new();
    let missing = s.root.path().join("absent.json");

    let error = install_into(&s.dir, Some(&missing), STAMP, &OPS).unwrap_err();

    assert!(error.contains("computer account"), "{error}");
}

#[test]
fn an_upgrade_without_policy_keeps_the_existing_file() {
    let s = Setup::new();
    let source = s.source(VALID);
    install_into(&s.dir, Some(&source), STAMP, &OPS).unwrap();

    let outcome = install_into(&s.dir, None, STAMP, &OPS).unwrap();

    assert_eq!(outcome.folder, FolderOutcome::Kept);
    assert!(!outcome.policy_written);
    assert_eq!(std::fs::read_to_string(s.policy()).unwrap(), VALID);
}

#[test]
fn a_new_policy_replaces_the_previous_one() {
    let s = Setup::new();
    install_into(&s.dir, Some(&s.source(VALID)), STAMP, &OPS).unwrap();
    let next = r#"{"schema_version":1,"settings":{"automatic_updates":false}}"#;

    install_into(&s.dir, Some(&s.source(next)), STAMP, &OPS).unwrap();

    assert_eq!(std::fs::read_to_string(s.policy()).unwrap(), next);
    assert!(!s.dir.join("managed_settings.json.tmp").exists());
}

#[test]
fn a_folder_owned_by_a_user_is_moved_aside() {
    let s = Setup::new();
    std::fs::create_dir(&s.dir).unwrap();
    std::fs::write(s.dir.join("UTILISATEUR"), "").unwrap();
    std::fs::write(s.policy(), r#"{"schema_version":1,"settings":{}}"#).unwrap();

    let outcome = install_into(&s.dir, None, STAMP, &OPS).unwrap();

    assert_eq!(outcome.folder, FolderOutcome::ReplacedUntrusted(s.aside()));
    assert!(s.aside().join("UTILISATEUR").exists());
    assert!(s.dir.is_dir());
    assert!(
        !s.policy().exists(),
        "le fichier déposé par l'utilisateur ne survit pas"
    );
}

#[cfg(unix)]
#[test]
fn a_linked_folder_is_moved_aside_without_touching_its_target() {
    let s = Setup::new();
    let target = s.root.path().join("cible");
    std::fs::create_dir(&target).unwrap();
    std::os::unix::fs::symlink(&target, &s.dir).unwrap();

    let outcome = install_into(&s.dir, Some(&s.source(VALID)), STAMP, &OPS).unwrap();

    assert_eq!(outcome.folder, FolderOutcome::ReplacedUntrusted(s.aside()));
    assert!(
        std::fs::symlink_metadata(s.aside())
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert!(!target.join("managed_settings.json").exists());
    assert_eq!(std::fs::read_to_string(s.policy()).unwrap(), VALID);
}

#[cfg(unix)]
#[test]
fn a_linked_policy_file_is_replaced_not_followed() {
    let s = Setup::new();
    install_into(&s.dir, None, STAMP, &OPS).unwrap();
    let target = s.root.path().join("ailleurs.json");
    std::fs::write(&target, "intact").unwrap();
    std::os::unix::fs::symlink(&target, s.policy()).unwrap();

    install_into(&s.dir, Some(&s.source(VALID)), STAMP, &OPS).unwrap();

    assert_eq!(std::fs::read_to_string(&target).unwrap(), "intact");
    assert!(
        !std::fs::symlink_metadata(s.policy())
            .unwrap()
            .file_type()
            .is_symlink()
    );
    assert_eq!(std::fs::read_to_string(s.policy()).unwrap(), VALID);
}

#[test]
fn uninstall_removes_our_folder() {
    let s = Setup::new();
    install_into(&s.dir, Some(&s.source(VALID)), STAMP, &OPS).unwrap();

    assert_eq!(remove_from(&s.dir, &OPS).unwrap(), RemoveOutcome::Removed);
    assert!(!s.dir.exists());
}

#[test]
fn uninstall_leaves_a_folder_that_is_not_ours() {
    let s = Setup::new();
    std::fs::create_dir(&s.dir).unwrap();
    std::fs::write(s.dir.join("UTILISATEUR"), "").unwrap();

    assert_eq!(
        remove_from(&s.dir, &OPS).unwrap(),
        RemoveOutcome::LeftUntrusted
    );
    assert!(s.dir.join("UTILISATEUR").exists());
}

#[cfg(unix)]
#[test]
fn uninstall_never_follows_a_link() {
    let s = Setup::new();
    let target = s.root.path().join("cible");
    std::fs::create_dir(&target).unwrap();
    std::fs::write(target.join("precieux"), "").unwrap();
    std::os::unix::fs::symlink(&target, &s.dir).unwrap();

    assert_eq!(
        remove_from(&s.dir, &OPS).unwrap(),
        RemoveOutcome::LeftUntrusted
    );
    assert!(target.join("precieux").exists());

    // Lien à l'intérieur de notre dossier : retiré sans toucher sa cible.
    std::fs::remove_file(&s.dir).unwrap();
    install_into(&s.dir, None, STAMP, &OPS).unwrap();
    std::os::unix::fs::symlink(&target, s.dir.join("lien")).unwrap();
    assert_eq!(remove_from(&s.dir, &OPS).unwrap(), RemoveOutcome::Removed);
    assert!(target.join("precieux").exists());
}

#[test]
fn uninstall_without_folder_is_fine() {
    let s = Setup::new();
    assert_eq!(remove_from(&s.dir, &OPS).unwrap(), RemoveOutcome::Absent);
}

#[test]
fn stamps_are_utc_dates() {
    assert_eq!(utc_stamp(0), "19700101-000000");
    assert_eq!(utc_stamp(1_797_084_900), "20261212-141500");
    assert_eq!(utc_stamp(951_782_400), "20000229-000000");
}
