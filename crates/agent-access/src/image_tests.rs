//! Images jointes dans `Document.markdown` (issue 800) : adresse
//! `attachment://`, source enregistrée pour le chat, image de niveau bloc.

use super::*;

fn body_to_markdown(body: &str, format: &str) -> String {
    render_body_markdown(body, format, ImageSources::Attachment)
}

async fn test_db() -> syntheo_db_core::Db {
    let db = syntheo_db_core::Db::connect_memory_plain().await.unwrap();
    syntheo_db_app::prepare_schema(&db).await.unwrap();
    db
}

fn image_body(attrs: Value) -> String {
    serde_json::json!({
        "type": "doc",
        "content": [{
            "type": "paragraph",
            "content": [{"type": "image", "attrs": attrs}]
        }]
    })
    .to_string()
}

/// Table de cas commune avec l'encodeur TypeScript `attachmentImageSrc`
/// (issue 800) : les deux côtés doivent écrire la même adresse.
#[test]
fn attachment_image_matches_the_shared_case_table() {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../packages/editor/src/attachment-image-cases.json"
    ))
    .unwrap();
    assert!(cases.len() >= 15);
    for case in cases {
        let id = case["id"].as_str().unwrap();
        let encoded = case["encoded"].as_str().unwrap();
        assert_eq!(attachment_image_src(id), encoded, "{}", case["name"]);
        let body = image_body(serde_json::json!({
            "src": null,
            "alt": "Tableau",
            "title": null,
            "attachmentId": id,
        }));
        assert_eq!(
            body_to_markdown(&body, "prosemirror_json"),
            format!("![Tableau]({encoded})"),
            "{}",
            case["name"]
        );
    }
}

#[test]
fn attachment_image_replaces_a_local_source() {
    // Corps ancien qui porte encore une adresse locale à côté de
    // l'identifiant : seul `attachment://` sort, jamais le chemin.
    let body = image_body(serde_json::json!({
        "src": "asset://localhost/home/alice/sessions/s1/attachments/capture%201.png",
        "alt": "Schéma",
        "attachmentId": "capture 1.png",
    }));
    assert_eq!(
        body_to_markdown(&body, "prosemirror_json"),
        "![Schéma](attachment://capture%201.png)"
    );
}

#[test]
fn attachment_image_prefers_the_shared_identifier() {
    // Même ordre que l'affichage de la note et que `summaryBodyToMarkdown`.
    let body = image_body(serde_json::json!({
        "alt": "",
        "sharedAttachmentId": "partagée.png",
        "attachmentId": "locale.png",
    }));
    assert_eq!(
        body_to_markdown(&body, "prosemirror_json"),
        "![](attachment://partag%C3%A9e.png)"
    );
    let body = image_body(serde_json::json!({
        "alt": "",
        "sharedAttachmentId": "",
        "attachmentId": "locale.png",
    }));
    assert_eq!(
        body_to_markdown(&body, "prosemirror_json"),
        "![](attachment://locale.png)"
    );
}

#[test]
fn image_without_identifier_is_unchanged() {
    let body = image_body(serde_json::json!({
        "src": "https://example.com/logo.png",
        "alt": "Logo",
        "attachmentId": null,
    }));
    assert_eq!(
        body_to_markdown(&body, "prosemirror_json"),
        "![Logo](https://example.com/logo.png)"
    );
    let body = image_body(serde_json::json!({"alt": "Vide", "attachmentId": ""}));
    assert_eq!(body_to_markdown(&body, "prosemirror_json"), "![Vide]()");
}

#[test]
fn attachment_image_nested_in_a_list_is_rewritten() {
    let body = serde_json::json!({
        "type": "doc",
        "content": [{
            "type": "bulletList",
            "content": [{
                "type": "listItem",
                "content": [{
                    "type": "paragraph",
                    "content": [
                        {"type": "text", "text": "Voir "},
                        {"type": "image", "attrs": {"alt": "Plan", "attachmentId": "plan (2).png"}}
                    ]
                }]
            }]
        }]
    })
    .to_string();
    assert_eq!(
        body_to_markdown(&body, "prosemirror_json"),
        "- Voir ![Plan](attachment://plan%20%282%29.png)"
    );
}

/// Les cinq sorties passent par `Document.markdown` : lecture d'une réunion
/// (MCP, `meetings get`, `meetings note`, webhook), `Meeting::to_markdown`,
/// export dossier et Markdown courant d'une proposition (issue 800).
#[tokio::test]
async fn every_meeting_output_carries_the_attachment_image() {
    let db = test_db().await;
    sqlx::query(
        "INSERT INTO sessions (id, title, started_at, owner_user_id)
         VALUES ('meeting-1', 'Revue', '2026-07-13', 'self-1')",
    )
    .execute(db.pool())
    .await
    .unwrap();
    let memo = image_body(serde_json::json!({
        "src": "asset://localhost/tmp/capture.png",
        "alt": "Tableau",
        "attachmentId": "capture 1.png",
    }));
    let summary = image_body(serde_json::json!({
        "alt": "Schéma",
        "attachmentId": "schéma (v2).png",
    }));
    sqlx::query(
        "INSERT INTO session_documents
         (id, session_id, kind, body_format, body, title)
         VALUES
         ('meeting-1', 'meeting-1', 'note', 'prosemirror_json', ?, 'Notes'),
         ('summary-1', 'meeting-1', 'summary', 'prosemirror_json', ?, 'Synthèse')",
    )
    .bind(&memo)
    .bind(&summary)
    .execute(db.pool())
    .await
    .unwrap();
    let memo_image = "![Tableau](attachment://capture%201.png)";
    let summary_image = "![Schéma](attachment://sch%C3%A9ma%20%28v2%29.png)";

    let export = get_meeting_export(db.pool(), "meeting-1".to_string())
        .await
        .unwrap();
    assert_eq!(export.meeting.note.as_ref().unwrap().markdown, memo_image);
    assert_eq!(export.meeting.summaries[0].markdown, summary_image);
    for markdown in [
        export.meeting.to_markdown(),
        export.to_markdown(),
        export.to_export_markdown(ExportLocale::Fr),
        serde_json::to_string(&export.meeting).unwrap(),
    ] {
        assert!(
            markdown.contains("attachment://capture%201.png"),
            "{markdown}"
        );
        assert!(
            markdown.contains("attachment://sch%C3%A9ma%20%28v2%29.png"),
            "{markdown}"
        );
        assert!(!markdown.contains("asset://"), "{markdown}");
    }

    let proposal = create_proposal(
        db.pool(),
        CreateProposalInput {
            meeting_id: "meeting-1".to_string(),
            kind: "memo_replace".to_string(),
            target_id: None,
            content: format!("Nouveau texte\n\n{memo_image}"),
            source: Some("mcp".to_string()),
        },
    )
    .await
    .unwrap();
    assert_eq!(proposal.current_markdown, memo_image);
}

/// Contexte du chat (`plugins/db` `get_meeting`, issue 800) : la source
/// enregistrée dans le corps est gardée telle quelle (vide pour la synthèse),
/// alors que l'export MCP écrit `attachment://`.
#[tokio::test]
async fn chat_context_keeps_the_stored_image_source() {
    let db = test_db().await;
    sqlx::query(
        "INSERT INTO sessions (id, title, started_at, owner_user_id)
         VALUES ('meeting-1', 'Revue', '2026-07-13', 'self-1')",
    )
    .execute(db.pool())
    .await
    .unwrap();
    let memo = image_body(serde_json::json!({
        "src": "asset://localhost/tmp/capture.png",
        "alt": "Tableau",
        "attachmentId": "capture 1.png",
    }));
    let summary = image_body(serde_json::json!({
        "src": null,
        "alt": "Schéma",
        "attachmentId": "schéma.png",
    }));
    sqlx::query(
        "INSERT INTO session_documents
         (id, session_id, kind, body_format, body, title)
         VALUES
         ('meeting-1', 'meeting-1', 'note', 'prosemirror_json', ?, 'Notes'),
         ('summary-1', 'meeting-1', 'summary', 'prosemirror_json', ?, 'Synthèse')",
    )
    .bind(&memo)
    .bind(&summary)
    .execute(db.pool())
    .await
    .unwrap();
    let chat = get_meeting_for_chat(
        db.pool(),
        GetMeetingInput {
            meeting_id: "meeting-1".to_string(),
        },
    )
    .await
    .unwrap();
    let chat_note = &chat.note.as_ref().unwrap().markdown;
    assert_eq!(chat_note, "![Tableau](asset://localhost/tmp/capture.png)");
    assert_eq!(chat.summaries[0].markdown, "![Schéma]()");
    assert!(
        !serde_json::to_string(&chat)
            .unwrap()
            .contains("attachment://")
    );

    let export = get_meeting_export(db.pool(), "meeting-1".to_string())
        .await
        .unwrap();
    assert_eq!(
        export.meeting.note.as_ref().unwrap().markdown,
        "![Tableau](attachment://capture%201.png)"
    );
    assert_eq!(
        export.meeting.summaries[0].markdown,
        "![Schéma](attachment://sch%C3%A9ma.png)"
    );
    let mcp = get_meeting(
        db.pool(),
        GetMeetingInput {
            meeting_id: "meeting-1".to_string(),
        },
    )
    .await
    .unwrap();
    assert_eq!(mcp, export.meeting);
}

/// Corps réel d'une note : l'image est un nœud de niveau document (groupe
/// `block`, remontée par `liftBlockImages` côté TypeScript), entre deux
/// paragraphes.
fn block_image_note() -> String {
    serde_json::json!({
        "type": "doc",
        "content": [
            {"type": "paragraph", "content": [{"type": "text", "text": "Avant"}]},
            {"type": "image", "attrs": {
                "src": "asset://localhost/tmp/capture.png",
                "alt": "Tableau",
                "title": null,
                "attachmentId": "capture 1.png",
            }},
            {"type": "paragraph", "content": [{"type": "text", "text": "Après"}]},
        ]
    })
    .to_string()
}

#[test]
fn block_image_stands_alone_between_paragraphs() {
    assert_eq!(
        body_to_markdown(&block_image_note(), "prosemirror_json"),
        "Avant\n\n![Tableau](attachment://capture%201.png)\n\nAprès"
    );
}

#[test]
fn chat_block_image_stands_alone_between_paragraphs() {
    // Le chat garde la source enregistrée, mais pas un rendu collé.
    assert_eq!(
        render_body_markdown(
            &block_image_note(),
            "prosemirror_json",
            ImageSources::Stored
        ),
        "Avant\n\n![Tableau](asset://localhost/tmp/capture.png)\n\nAprès"
    );
}

/// Table commune avec `md2json` côté TypeScript
/// (`packages/editor/src/attachment-image.test.ts`) : ce que le Rust écrit pour
/// une image de niveau bloc (issue 800). Le TypeScript relit une image enfant
/// direct du document en image de niveau document, une image d'élément de
/// liste ou de citation en paragraphe de cet élément (`tree` du cas).
#[test]
fn block_images_match_the_shared_case_table() {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../packages/editor/src/block-image-markdown-cases.json"
    ))
    .unwrap();
    // 27 cas dans la table : un cas perdu (fusion, édition) fait échouer le test.
    assert!(cases.len() >= 27, "{} cas", cases.len());
    for case in cases {
        assert_eq!(
            body_to_markdown(&case["doc"].to_string(), "prosemirror_json"),
            case["markdown"].as_str().unwrap(),
            "{}",
            case["name"]
        );
    }
}

/// Note avec texte barré et image jointe (issue 830) : le sérialiseur
/// échouait sur la marque `strike` et toute la note sortait en JSON brut, sans
/// la ligne `attachment://`.
#[test]
fn struck_text_keeps_markdown_and_attachment_line() {
    let body = serde_json::json!({
        "type": "doc",
        "content": [
            {"type": "paragraph", "content": [
                {"type": "text", "text": "Point "},
                {"type": "text", "marks": [{"type": "strike"}], "text": "abandonné"},
                {"type": "text", "text": " maintenu"},
            ]},
            {"type": "image", "attrs": {
                "src": "asset://localhost/tmp/capture.png",
                "alt": "Tableau",
                "title": null,
                "attachmentId": "capture 1.png",
            }},
        ]
    })
    .to_string();
    let markdown = body_to_markdown(&body, "prosemirror_json");
    assert_eq!(
        markdown,
        "Point ~~abandonné~~ maintenu\n\n![Tableau](attachment://capture%201.png)"
    );
    assert!(!markdown.contains("\"type\""), "{markdown}");
    assert!(!markdown.contains("asset://"), "{markdown}");
}
