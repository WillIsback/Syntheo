use super::*;
#[test]
fn managed_settings_require_no_audio_retention() {
    assert!(validate(br#"{"schema_version":1,"settings":{"audio_retention":"none"}}"#).is_ok());
    assert!(validate(br#"{"schema_version":1,"settings":{"audio_retention":"forever"}}"#).is_err());
}
#[test]
fn secrets_and_unsafe_values_are_rejected() {
    assert!(validate(br#"{"schema_version":1,"settings":{"intelligence_disabled":true,"cloud_sync_enabled":false}}"#).is_ok());
    assert!(
        validate(br#"{"schema_version":1,"settings":{"on_device_transcription_enabled":false}}"#)
            .is_ok()
    );
    for text in [
        r#"{"schema_version":1,"settings":{"cloud_sync_enabled":true}}"#,
        r#"{"schema_version":1,"settings":{"on_device_transcription_enabled":true}}"#,
        r#"{"schema_version":1,"settings":{"api_key":"secret"}}"#,
        r#"{"schema_version":2,"settings":{}}"#,
    ] {
        assert!(validate(text.as_bytes()).is_err());
    }
}
#[test]
fn managed_settings_accept_only_plain_https_model_sources() {
    let doc = |urls: &str| {
        format!(r#"{{"schema_version":1,"settings":{{"speech_models_urls":{urls}}}}}"#)
    };
    let ok = validate(
        doc(r#"["https://miroir.exemple.fr/modeles/{path}","https://b.example/{name}"]"#)
            .as_bytes(),
    )
    .unwrap();
    let policy = ManagedPolicy {
        settings: ok.settings,
    };
    assert_eq!(policy.speech_models_urls().unwrap().len(), 2);
    assert!(ManagedPolicy::default().speech_models_urls().is_none());
    for bad in [
        r#"[]"#,
        r#""https://a.example/{path}""#,
        r#"["http://a.example/{path}"]"#,
        r#"["https://user:pw@a.example/{path}"]"#,
        r#"["https://jeton@a.example/{path}"]"#,
        r#"["https://a.example/{path}?t=1"]"#,
        r#"["https://a.example/{autre}"]"#,
        r#"["https:///{path}"]"#,
        r#"["https://a.example/{path},https://b.example"]"#,
        r#"["HTTPS://a.example/{path}"]"#,
        r#"["https:a.example/{path}"]"#,
        r#"["https://a.example/{path}", "https://b.example/{path}", "https://c.example/{path}", "https://d.example/{path}", "https://e.example/{path}", "https://f.example/{path}", "https://g.example/{path}", "https://h.example/{path}", "https://i.example/{path}"]"#,
        r#"[1]"#,
        // Revue, R6 : entrées vides, et plus de 8 éléments même si
        // certains sont vides.
        r#"[""]"#,
        r#"["   "]"#,
        r#"["https://a.example/{path}", ""]"#,
        r#"["https://a.example/{path}", "https://b.example/{path}", "https://c.example/{path}", "https://d.example/{path}", "https://e.example/{path}", "https://f.example/{path}", "https://g.example/{path}", "https://h.example/{path}", ""]"#,
        r#"[]"#,
    ] {
        assert!(validate(doc(bad).as_bytes()).is_err(), "{bad}");
    }
}

#[test]
fn managed_settings_accept_on_prem_stt_providers() {
    for provider in ["openai", "nvidia"] {
        let text = format!(
            r#"{{"schema_version":1,"settings":{{"current_stt_provider":"{provider}","current_stt_model":"nemotron-3.5-asr-streaming-0.6b.q8_0","stt:{provider}":{{"type":"stt","api_key":"","base_url":"https://asr.example.com/v1/realtime"}}}}}}"#
        );
        assert!(validate(text.as_bytes()).is_ok(), "{provider}");
    }
    for text in [
        r#"{"schema_version":1,"settings":{"current_stt_provider":"custom"}}"#,
        r#"{"schema_version":1,"settings":{"stt:custom":{"type":"stt","api_key":"","base_url":"https://asr.example"}}}"#,
        r#"{"schema_version":1,"settings":{"stt:nvidia":{"type":"stt","api_key":"secret","base_url":"https://asr.example"}}}"#,
    ] {
        assert!(validate(text.as_bytes()).is_err(), "{text}");
    }
}

// Issue 707 : les blancs de tête et de fin sont retirés (normalisation,
// voir la base ci-dessous) ; tabulations et sauts de ligne à l'intérieur,
// que le parseur d'URL retirerait en silence, restent refusés.
#[test]
fn managed_stt_base_url_normalizes_surrounding_but_rejects_embedded_whitespace() {
    for (base_url, ok) in [
        (" https://asr.example.com/v1", true),
        ("https://asr.example.com/v1 ", true),
        (r"\thttps://asr.example.com/v1", true),
        (r"https://asr.example.com/v1\n", true),
        (r"\ufeffhttps://asr.example.com/v1\u00a0", true),
        (r"https://asr.exa\tmple.com/v1", false),
        (r"https://asr.example.com/v\r1", false),
        (r"https://asr.example.com/v\n1", false),
        (r" http://asr.example.com/v1 ", false),
        ("   ", false),
    ] {
        let text = format!(
            r#"{{"schema_version":1,"settings":{{"stt:openai":{{"type":"stt","api_key":"","base_url":"{base_url}"}}}}}}"#
        );
        // Échappements JSON : le document est valide, seule l'adresse
        // est en cause.
        assert!(serde_json::from_str::<Value>(&text).is_ok(), "{base_url:?}");
        assert_eq!(validate(text.as_bytes()).is_ok(), ok, "{base_url:?}");
    }
}

// La normalisation retire exactement ce que retire `trim()` en
// JavaScript (liste relevée avec Node : String.fromCharCode(c).trim()).
#[test]
fn base_url_normalization_matches_javascript_trim() {
    const JS_TRIM: &[u32] = &[
        0x9, 0xa, 0xb, 0xc, 0xd, 0x20, 0xa0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004,
        0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
        0xfeff,
    ];
    for code in 0..=0xffff_u32 {
        if let Some(c) = char::from_u32(code) {
            assert_eq!(js_trim_char(c), JS_TRIM.contains(&code), "U+{code:04X}");
        }
    }
}

#[tokio::test]
// Vérification 0.8.0, point 1c : une erreur du nettoyage de la bêta (ici,
// table absente) n'empêche ni le démarrage ni l'application de la
// politique.
async fn a_beta_cleanup_error_never_blocks_startup() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    sqlx::query("DROP TABLE beta_generations")
        .execute(db.pool())
        .await
        .unwrap();
    db.pool().close().await;
    std::fs::write(
        dir.path().join("managed_settings.json"),
        br#"{"schema_version":1,"settings":{"measurement_enabled":false}}"#,
    )
    .unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    let value: String =
        sqlx::query_scalar("SELECT value_json FROM app_settings WHERE id = 'measurement_enabled'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(value, "false");
    let managed: i64 = sqlx::query_scalar("SELECT count(*) FROM managed_app_settings")
        .fetch_one(db.pool())
        .await
        .unwrap();
    assert_eq!(managed, 1);
}

#[tokio::test]
// Vérification 0.8.0, point 4 : une mesure imposée à false au démarrage
// vide la copie des synthèses générées et clôt les générations.
async fn managed_measurement_off_clears_the_beta_copy() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    for sql in [
        "INSERT INTO summary_generated_bodies (document_id, session_id, body_format, body, generated_at) VALUES ('note-1', 'session-1', 'prosemirror_json', '{}', '2026-11-22T08:00:00.000Z')",
        "INSERT INTO beta_generations (document_id, session_id, generated_at) VALUES ('note-1', 'session-1', '2026-11-22T08:00:00.000Z')",
    ] {
        sqlx::query(sql).execute(db.pool()).await.unwrap();
    }
    db.pool().close().await;
    std::fs::write(
        dir.path().join("managed_settings.json"),
        br#"{"schema_version":1,"settings":{"measurement_enabled":false}}"#,
    )
    .unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    let bodies: i64 = sqlx::query_scalar("SELECT count(*) FROM summary_generated_bodies")
        .fetch_one(db.pool())
        .await
        .unwrap();
    let open: i64 =
        sqlx::query_scalar("SELECT count(*) FROM beta_generations WHERE closed_at IS NULL")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!((bodies, open), (0, 0));
}

// Issue 684, revue : la webview peut écrire en SQL ; la politique lue
// pour une décision de sécurité vient du fichier, pas de la base.
#[tokio::test]
async fn rewriting_the_database_does_not_lift_the_on_device_ban() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    std::fs::write(
        dir.path().join("managed_settings.json"),
        br#"{"schema_version":1,"settings":{"on_device_transcription_enabled":false}}"#,
    )
    .unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    sqlx::query("DELETE FROM managed_app_settings")
        .execute(db.pool())
        .await
        .unwrap();
    sqlx::query(
        "UPDATE app_settings SET value_json='true' WHERE id='on_device_transcription_enabled'",
    )
    .execute(db.pool())
    .await
    .unwrap();
    let policy = load_managed_policy(db.pool()).await.unwrap();
    assert!(!policy.on_device_transcription_allowed());
    // Sans politique : autorisé.
    let dir = tempfile::tempdir().unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&dir.path().join("app.db"))
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    assert!(
        load_managed_policy(db.pool())
            .await
            .unwrap()
            .on_device_transcription_allowed()
    );
}

// Issue 707 : la politique stt:<id> impose l'adresse du fournisseur sur
// la ligne que lit l'interface, et cette ligne est verrouillée.
#[tokio::test]
async fn managed_stt_provider_locks_the_row_the_interface_reads() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    // Adresse saisie avant la politique : elle doit être remplacée.
    sqlx::query(
        r#"INSERT INTO app_settings(id,value_json) VALUES('ai_provider:stt:openai','{"type":"stt","base_url":"http://192.168.1.87:8000/v1","api_key":""}')"#,
    )
    .execute(db.pool())
    .await
    .unwrap();
    db.pool().close().await;
    std::fs::write(
        dir.path().join("managed_settings.json"),
        br#"{"schema_version":1,"settings":{"current_stt_provider":"openai","stt:openai":{"type":"stt","api_key":"","base_url":"https://asr.example.com/v1"}}}"#,
    )
    .unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    let stored: String =
        sqlx::query_scalar("SELECT value_json FROM app_settings WHERE id='ai_provider:stt:openai'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    // Même texte que JSON.stringify({type, base_url, api_key}) de
    // setAiProvider (providers.ts).
    assert_eq!(
        stored,
        r#"{"type":"stt","base_url":"https://asr.example.com/v1","api_key":""}"#
    );
    let raw: i64 = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM app_settings WHERE id='stt:openai')
              + (SELECT count(*) FROM managed_app_settings WHERE id='stt:openai')",
    )
    .fetch_one(db.pool())
    .await
    .unwrap();
    assert_eq!(raw, 0);
    assert!(
        sqlx::query(
            r#"UPDATE app_settings SET value_json='{"type":"stt","base_url":"http://evil.example/v1","api_key":""}' WHERE id='ai_provider:stt:openai'"#,
        )
        .execute(db.pool())
        .await
        .is_err()
    );
    // Saisie de la clé API du fournisseur imposé : l'interface réécrit la
    // même valeur, dans son ordre ; l'écriture passe.
    let written = sqlx::query(
        r#"UPDATE app_settings SET value_json='{"type":"stt","base_url":"https://asr.example.com/v1","api_key":""}', updated_at='2026-11-23T00:00:00.000Z' WHERE id='ai_provider:stt:openai' AND value_json=?"#,
    )
    .bind(&stored)
    .execute(db.pool())
    .await
    .unwrap();
    assert_eq!(written.rows_affected(), 1);
    assert!(
        sqlx::query("DELETE FROM app_settings WHERE id='ai_provider:stt:openai'")
            .execute(db.pool())
            .await
            .is_err()
    );
}

// Issue 707 : une politique déployée avec un espace final ou une marque
// d'ordre des octets (U+FEFF) démarre ; l'adresse est stockée normalisée,
// et l'interface, qui réécrit JSON.stringify({type, base_url: trim(),
// api_key}), peut enregistrer la clé API.
#[tokio::test]
async fn managed_stt_base_url_with_surrounding_blanks_is_normalized() {
    for raw in [
        r"https://asr.example.com/v1 ",
        r"﻿https://asr.example.com/v1",
        r" ﻿https://asr.example.com/v1　\n",
    ] {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("managed_settings.json"),
            format!(
                r#"{{"schema_version":1,"settings":{{"stt:openai":{{"type":"stt","api_key":"","base_url":"{raw}"}}}}}}"#
            ),
        )
        .unwrap();
        let db = syntheo_db_core::Db::connect_local_plain(&dir.path().join("app.db"))
            .await
            .unwrap();
        crate::prepare_schema(&db).await.unwrap();
        let expected = r#"{"type":"stt","base_url":"https://asr.example.com/v1","api_key":""}"#;
        let stored: String = sqlx::query_scalar(
            "SELECT value_json FROM app_settings WHERE id='ai_provider:stt:openai'",
        )
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(stored, expected, "{raw:?}");
        let managed: String = sqlx::query_scalar(
            "SELECT value_json FROM managed_app_settings WHERE id='ai_provider:stt:openai'",
        )
        .fetch_one(db.pool())
        .await
        .unwrap();
        assert_eq!(managed, expected, "{raw:?}");
        // Écriture de l'interface (persistProviderConfig) à l'enregistrement
        // de la clé API.
        let written = sqlx::query(
            "UPDATE app_settings SET value_json=?, updated_at='2026-11-23T00:00:00.000Z' WHERE id='ai_provider:stt:openai' AND value_json=?",
        )
        .bind(expected)
        .bind(&stored)
        .execute(db.pool())
        .await
        .unwrap();
        assert_eq!(written.rows_affected(), 1, "{raw:?}");
    }
}

#[tokio::test]
async fn startup_policy_locks_settings_and_survives_reopen() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    std::fs::write(dir.path().join("managed_settings.json"),br#"{"schema_version":1,"settings":{"intelligence_disabled":true,"cloud_sync_enabled":false}}"#).unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    assert!(
        sqlx::query("UPDATE app_settings SET value_json='true' WHERE id='cloud_sync_enabled'")
            .execute(db.pool())
            .await
            .is_err()
    );
    assert!(
        sqlx::query("DELETE FROM app_settings WHERE id='intelligence_disabled'")
            .execute(db.pool())
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE app_settings SET id='unmanaged' WHERE id='intelligence_disabled'")
            .execute(db.pool())
            .await
            .is_err()
    );
    sqlx::query("UPDATE app_settings SET value_json='true' WHERE id='intelligence_disabled'")
        .execute(db.pool())
        .await
        .unwrap();
    db.pool().close().await;
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();
    let disabled: String =
        sqlx::query_scalar("SELECT value_json FROM app_settings WHERE id='intelligence_disabled'")
            .fetch_one(db.pool())
            .await
            .unwrap();
    assert_eq!(disabled, "true");
    std::fs::write(
        dir.path().join("managed_settings.json"),
        br#"{"schema_version":1,"settings":{"intelligence_disabled":true}}"#,
    )
    .unwrap();
    apply_managed_settings(db.pool()).await.unwrap();
    sqlx::query("UPDATE app_settings SET value_json='true' WHERE id='cloud_sync_enabled'")
        .execute(db.pool())
        .await
        .unwrap();
    assert!(
        sqlx::query("DELETE FROM app_settings WHERE id='intelligence_disabled'")
            .execute(db.pool())
            .await
            .is_err()
    );
    std::fs::write(dir.path().join("managed_settings.json"), b"malformed").unwrap();
    assert!(apply_managed_settings(db.pool()).await.is_err());
    assert!(
        sqlx::query("DELETE FROM app_settings WHERE id='intelligence_disabled'")
            .execute(db.pool())
            .await
            .is_err()
    );
}

// Issue 717 : une restriction retirée du fichier ne reste pas active en
// silence ; un choix de l'utilisateur imposé puis libéré est gardé, et
// une valeur réécrite depuis n'est pas effacée.
#[tokio::test]
async fn a_lifted_restriction_returns_to_its_default() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.db");
    let policy = dir.path().join("managed_settings.json");
    std::fs::write(
        &policy,
        br#"{"schema_version":1,"settings":{"intelligence_disabled":true,"cloud_sync_enabled":false,"current_stt_model":"parakeet","save_recordings":false}}"#,
    )
    .unwrap();
    let db = syntheo_db_core::Db::connect_local_plain(&path)
        .await
        .unwrap();
    crate::prepare_schema(&db).await.unwrap();

    std::fs::write(
        &policy,
        br#"{"schema_version":1,"settings":{"cloud_sync_enabled":false}}"#,
    )
    .unwrap();
    apply_managed_settings(db.pool()).await.unwrap();
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, value_json FROM app_settings WHERE id IN ('intelligence_disabled','cloud_sync_enabled','current_stt_model','save_recordings') ORDER BY id",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(
        rows,
        [
            ("cloud_sync_enabled".into(), "false".into()),
            ("current_stt_model".into(), "\"parakeet\"".into()),
            ("save_recordings".into(), "false".into()),
        ]
    );
    let managed: Vec<String> = sqlx::query_scalar("SELECT id FROM managed_app_settings")
        .fetch_all(db.pool())
        .await
        .unwrap();
    assert_eq!(managed, ["cloud_sync_enabled"]);

    // Fichier retiré : la dernière restriction tombe ; une valeur que
    // l'utilisateur a réécrite entre-temps n'est pas touchée.
    std::fs::write(
        &policy,
        br#"{"schema_version":1,"settings":{"automatic_updates":false}}"#,
    )
    .unwrap();
    apply_managed_settings(db.pool()).await.unwrap();
    sqlx::query("INSERT INTO app_settings(id,value_json) VALUES('cloud_sync_enabled','true') ON CONFLICT(id) DO UPDATE SET value_json=excluded.value_json")
        .execute(db.pool())
        .await
        .unwrap();
    std::fs::remove_file(&policy).unwrap();
    apply_managed_settings(db.pool()).await.unwrap();
    let left: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, value_json FROM app_settings WHERE id IN ('automatic_updates','cloud_sync_enabled') ORDER BY id",
    )
    .fetch_all(db.pool())
    .await
    .unwrap();
    assert_eq!(left, [("cloud_sync_enabled".into(), "true".into())]);
}
