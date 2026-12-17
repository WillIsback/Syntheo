// Issue 916 : la politique impose le serveur de synthèse comme celui de
// transcription, avec la clé `llm:<id>` et le même validateur que `stt:<id>`.
use super::*;

const ADDRESS: &str = "https://synthese.exemple.fr/v1";

fn doc(settings: &str) -> String {
    format!(r#"{{"schema_version":1,"settings":{{{settings}}}}}"#)
}

fn llm_server(base_url: &str, api_key: &str) -> String {
    format!(r#""llm:custom":{{"type":"llm","api_key":"{api_key}","base_url":"{base_url}"}}"#)
}

#[test]
fn managed_settings_accept_an_imposed_summary_server() {
    let full = doc(&format!(
        r#""current_llm_provider":"custom","current_llm_model":"modele-synthese-8b",{}"#,
        llm_server(ADDRESS, "")
    ));
    assert!(validate(full.as_bytes()).is_ok());
    // Politique partielle : l'adresse seule, ou le modèle seul.
    assert!(validate(doc(&llm_server(ADDRESS, "")).as_bytes()).is_ok());
    assert!(validate(doc(r#""current_llm_model":"modele-synthese-8b""#).as_bytes()).is_ok());
    // Couper la synthèse reste possible.
    assert!(
        validate(doc(r#""current_llm_provider":"","current_llm_model":"""#).as_bytes()).is_ok()
    );
}

#[test]
fn managed_summary_server_is_validated_like_the_transcription_server() {
    let long_model = "m".repeat(201);
    let bad = [
        // HTTP en clair, identifiants, requête dans l'adresse.
        llm_server("http://synthese.exemple.fr/v1", ""),
        llm_server("https://agent:motdepasse@synthese.exemple.fr/v1", ""),
        llm_server("https://synthese.exemple.fr/v1?cle=1", ""),
        // Une clé d'API n'est jamais dans la politique.
        llm_server(ADDRESS, "secret"),
        // Type d'un autre serveur, champ en trop ou manquant.
        format!(r#""llm:custom":{{"type":"stt","api_key":"","base_url":"{ADDRESS}"}}"#),
        format!(r#""llm:custom":{{"type":"llm","api_key":"","base_url":"{ADDRESS}","x":1}}"#),
        format!(r#""llm:custom":{{"type":"llm","base_url":"{ADDRESS}"}}"#),
        // Serveur de synthèse inconnu de l'interface, ou rangé sous stt.
        format!(r#""llm:openai":{{"type":"llm","api_key":"","base_url":"{ADDRESS}"}}"#),
        format!(r#""stt:custom":{{"type":"llm","api_key":"","base_url":"{ADDRESS}"}}"#),
        // Fournisseur que l'interface ne sait pas servir, modèle trop long.
        r#""current_llm_provider":"openai""#.to_owned(),
        r#""current_llm_provider":true"#.to_owned(),
        format!(r#""current_llm_model":"{long_model}""#),
    ];
    for settings in bad {
        assert!(validate(doc(&settings).as_bytes()).is_err(), "{settings}");
    }
}

async fn open(dir: &std::path::Path) -> syntheo_db_core::Db {
    let db = syntheo_db_core::Db::connect_local_plain(&dir.join("app.db"))
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    db
}

#[tokio::test]
async fn managed_summary_server_locks_the_row_the_interface_reads() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(
        dir.path().join("managed_settings.json"),
        doc(&format!(
            r#""current_llm_provider":"custom","current_llm_model":"modele-synthese-8b",{}"#,
            llm_server(&format!(" {ADDRESS} "), "")
        )),
    )
    .unwrap();
    let db = open(dir.path()).await;
    apply_managed_settings_with(db.pool(), None).await.unwrap();

    // Ordre de setAiProvider (providers.ts) : l'interface réécrit la même
    // ligne en enregistrant la clé d'API au trousseau.
    let stored = format!(r#"{{"type":"llm","base_url":"{ADDRESS}","api_key":""}}"#);
    let row: String =
        sqlx::query_scalar("SELECT value_json FROM app_settings WHERE id='ai_provider:llm:custom'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(row, stored);
    let managed: Vec<String> =
        sqlx::query_scalar("SELECT id FROM managed_app_settings ORDER BY id")
            .fetch_all(db.pool())
            .await
            .unwrap();
    assert_eq!(
        managed,
        [
            "ai_provider:llm:custom",
            "current_llm_model",
            "current_llm_provider"
        ]
    );
    sqlx::query("UPDATE app_settings SET value_json=?, updated_at='2026-12-12T00:00:00.000Z' WHERE id='ai_provider:llm:custom'")
        .bind(&stored)
        .execute(db.pool())
        .await
        .unwrap();
    assert!(
        sqlx::query("UPDATE app_settings SET value_json=? WHERE id='ai_provider:llm:custom'")
            .bind(r#"{"type":"llm","base_url":"https://autre.exemple.fr/v1","api_key":""}"#)
            .execute(db.pool())
            .await
            .is_err()
    );
    assert!(
        sqlx::query(
            "UPDATE app_settings SET value_json='\"autre-modele\"' WHERE id='current_llm_model'"
        )
        .execute(db.pool())
        .await
        .is_err()
    );
}

// Comme current_stt_* (issue 717) : un serveur imposé puis libéré reste le
// choix de l'utilisateur ; seule la synthèse coupée ("") revient au défaut.
#[tokio::test]
async fn a_lifted_summary_server_is_kept_but_a_lifted_cut_is_not() {
    let dir = tempfile::tempdir().unwrap();
    let policy = dir.path().join("managed_settings.json");
    std::fs::write(
        &policy,
        doc(r#""current_llm_provider":"custom","current_llm_model":"modele-synthese-8b""#),
    )
    .unwrap();
    let db = open(dir.path()).await;
    apply_managed_settings_with(db.pool(), None).await.unwrap();
    std::fs::remove_file(&policy).unwrap();
    apply_managed_settings_with(db.pool(), None).await.unwrap();
    let select = "SELECT id, value_json FROM app_settings WHERE id IN ('current_llm_provider','current_llm_model') ORDER BY id";
    let rows: Vec<(String, String)> = sqlx::query_as(select).fetch_all(db.pool()).await.unwrap();
    assert_eq!(
        rows,
        [
            ("current_llm_model".into(), "\"modele-synthese-8b\"".into()),
            ("current_llm_provider".into(), "\"custom\"".into()),
        ]
    );

    std::fs::write(
        &policy,
        doc(r#""current_llm_provider":"","current_llm_model":"""#),
    )
    .unwrap();
    apply_managed_settings_with(db.pool(), None).await.unwrap();
    std::fs::remove_file(&policy).unwrap();
    apply_managed_settings_with(db.pool(), None).await.unwrap();
    let rows: Vec<(String, String)> = sqlx::query_as(select).fetch_all(db.pool()).await.unwrap();
    assert!(rows.is_empty(), "{rows:?}");
}
