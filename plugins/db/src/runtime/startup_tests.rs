//! Issue 968 : un verrou passager sur `app.db` au premier lancement ne doit
//! pas faire échouer le démarrage, alors qu'un second essai réussit.

use std::sync::Arc;
use std::time::Duration;

use sqlx::Connection;

use super::{PluginDbRuntime, open_app_db_unmigrated};

struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new() -> Self {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("syntheo-968-{}-{stamp}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Un autre acteur tient la base en écriture plus longtemps que le
/// `busy_timeout` (5 s) des connexions, puis la rend : le démarrage reprend
/// et réussit au lieu de publier un échec.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn startup_survives_a_lock_held_past_the_busy_timeout() {
    let dir = TempDir::new();
    let path = dir.0.join("app.db");
    let db = Arc::new(open_app_db_unmigrated(Some(&path)).await.unwrap());

    let mut holder = sqlx::SqliteConnection::connect(&format!("sqlite://{}", path.display()))
        .await
        .unwrap();
    sqlx::query("BEGIN EXCLUSIVE")
        .execute(&mut holder)
        .await
        .unwrap();

    let runtime = Arc::new(PluginDbRuntime::new(Arc::clone(&db)));
    let startup = {
        let runtime = Arc::clone(&runtime);
        tokio::spawn(async move { runtime.run_startup().await })
    };

    tokio::time::sleep(Duration::from_millis(6_000)).await;
    sqlx::query("COMMIT").execute(&mut holder).await.unwrap();
    holder.close().await.unwrap();

    startup.await.unwrap();
    runtime
        .wait_until_ready()
        .await
        .expect("startup retried after the lock was released");
}

/// Une erreur qui n'est pas un verrou échoue tout de suite, sans reprise.
#[test]
fn only_lock_errors_are_retried() {
    assert!(super::is_database_busy(
        "while executing migrations: error returned from database: (code: 5) database is locked"
    ));
    assert!(!super::is_database_busy("no such table: sessions"));
    assert!(!super::is_database_busy(
        "database was created by a newer version of Syntheo"
    ));
}
