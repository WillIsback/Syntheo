//! Politique d'administration machine (issue 914) : prioritaire sur celle du
//! profil, jamais lue au travers d'un lien symbolique.

use super::*;
use std::path::{Path, PathBuf};

struct Setup {
    _dir: tempfile::TempDir,
    db: syntheo_db_core::Db,
    profile: PathBuf,
    machine: PathBuf,
}

async fn setup() -> Setup {
    let dir = tempfile::tempdir().unwrap();
    let profile_dir = dir.path().join("profil");
    let machine_dir = dir.path().join("machine").join("Syntheo");
    std::fs::create_dir_all(&profile_dir).unwrap();
    std::fs::create_dir_all(&machine_dir).unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&profile_dir.join("app.db"))
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    Setup {
        profile: profile_dir.join("managed_settings.json"),
        machine: machine_dir.join("managed_settings.json"),
        _dir: dir,
        db,
    }
}

async fn managed_ids(pool: &SqlitePool) -> Vec<String> {
    sqlx::query_scalar("SELECT id FROM managed_app_settings ORDER BY id")
        .fetch_all(pool)
        .await
        .unwrap()
}

fn write(path: &Path, settings: &str) {
    std::fs::write(
        path,
        format!(r#"{{"schema_version":1,"settings":{settings}}}"#),
    )
    .unwrap();
}

#[tokio::test]
async fn machine_policy_alone_applies() {
    let s = setup().await;
    write(&s.machine, r#"{"intelligence_disabled":true}"#);
    apply_managed_settings_with(s.db.pool(), Some(&s.machine))
        .await
        .unwrap();
    assert_eq!(managed_ids(s.db.pool()).await, ["intelligence_disabled"]);
}

#[tokio::test]
async fn profile_policy_alone_applies_when_no_machine_policy() {
    let s = setup().await;
    write(&s.profile, r#"{"automatic_updates":false}"#);
    apply_managed_settings_with(s.db.pool(), Some(&s.machine))
        .await
        .unwrap();
    assert_eq!(managed_ids(s.db.pool()).await, ["automatic_updates"]);
    // Dossier machine absent : même comportement.
    let missing = s.machine.parent().unwrap().join("absent").join("x.json");
    apply_managed_settings_with(s.db.pool(), Some(&missing))
        .await
        .unwrap();
    assert_eq!(managed_ids(s.db.pool()).await, ["automatic_updates"]);
}

#[tokio::test]
async fn machine_policy_wins_and_profile_policy_is_ignored() {
    let s = setup().await;
    write(
        &s.profile,
        r#"{"intelligence_disabled":true,"on_device_transcription_enabled":false}"#,
    );
    write(&s.machine, r#"{"automatic_updates":false}"#);
    apply_managed_settings_with(s.db.pool(), Some(&s.machine))
        .await
        .unwrap();
    assert_eq!(managed_ids(s.db.pool()).await, ["automatic_updates"]);
    let policy = load_managed_policy_with(s.db.pool(), Some(&s.machine))
        .await
        .unwrap();
    assert!(policy.on_device_transcription_allowed());

    // Un profil invalide n'est même pas lu quand la machine décide.
    std::fs::write(&s.profile, b"malformed").unwrap();
    apply_managed_settings_with(s.db.pool(), Some(&s.machine))
        .await
        .unwrap();
}

#[tokio::test]
async fn invalid_machine_policy_refuses_startup() {
    let s = setup().await;
    write(&s.profile, r#"{"intelligence_disabled":true}"#);
    std::fs::write(&s.machine, b"malformed").unwrap();
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
    assert!(
        load_managed_policy_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
    write(&s.machine, r#"{"cloud_sync_enabled":true}"#);
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
    // Un dossier à la place du fichier est refusé, pas ignoré.
    std::fs::remove_file(&s.machine).unwrap();
    std::fs::create_dir(&s.machine).unwrap();
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
}

#[cfg(unix)]
#[tokio::test]
async fn symlinked_machine_policy_is_refused() {
    let s = setup().await;
    let target = s.machine.parent().unwrap().join("cible.json");
    write(&target, r#"{"intelligence_disabled":true}"#);
    std::os::unix::fs::symlink(&target, &s.machine).unwrap();
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
    // Lien vers une cible absente : refusé aussi, pas pris pour une absence.
    std::fs::remove_file(&target).unwrap();
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&s.machine))
            .await
            .is_err()
    );
}

#[cfg(unix)]
#[tokio::test]
async fn symlinked_machine_folder_is_refused() {
    let s = setup().await;
    let real = s.machine.parent().unwrap().parent().unwrap().join("reel");
    std::fs::create_dir(&real).unwrap();
    write(
        &real.join("managed_settings.json"),
        r#"{"intelligence_disabled":true}"#,
    );
    let linked = s.machine.parent().unwrap().parent().unwrap().join("lien");
    std::os::unix::fs::symlink(&real, &linked).unwrap();
    assert!(
        apply_managed_settings_with(s.db.pool(), Some(&linked.join("managed_settings.json")))
            .await
            .is_err()
    );
}

#[test]
fn machine_policy_location_per_platform() {
    let path = machine::platform_path();
    if cfg!(target_os = "linux") {
        assert_eq!(
            path,
            Some(PathBuf::from("/etc/syntheo/managed_settings.json"))
        );
    } else if cfg!(target_os = "macos") {
        assert_eq!(
            path,
            Some(PathBuf::from(
                "/Library/Application Support/Syntheo/managed_settings.json"
            ))
        );
    } else if cfg!(windows) {
        let path = path.unwrap();
        assert!(path.is_absolute());
        assert!(path.ends_with(r"Syntheo\managed_settings.json"));
    }
    // Les tests ne lisent jamais la politique réelle du poste.
    assert_eq!(machine::default_path(), None);
}
