use tauri::ipc::Channel;

use crate::{ExecuteProxyResult, ManagedState, QueryEvent, TransactionStatement};

#[tauri::command]
#[specta::specta]
pub(crate) async fn list_meetings(
    state: tauri::State<'_, ManagedState>,
    input: syntheo_agent_access::ListMeetingsInput,
) -> Result<syntheo_agent_access::MeetingPage, String> {
    syntheo_agent_access::list_meetings(state.pool(), input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn get_meeting(
    state: tauri::State<'_, ManagedState>,
    input: syntheo_agent_access::GetMeetingInput,
) -> Result<syntheo_agent_access::Meeting, String> {
    meeting_for_chat(state.pool(), input).await
}

/// Contexte du chat intégré (issue 800) : les images gardent la source
/// enregistrée, le plus souvent vide ; pas de réécriture `attachment://`.
/// Le chat n'affiche que les images `data:image/`. Séparé de la commande pour
/// être testé sans `State`.
async fn meeting_for_chat(
    pool: &sqlx::SqlitePool,
    input: syntheo_agent_access::GetMeetingInput,
) -> Result<syntheo_agent_access::Meeting, String> {
    syntheo_agent_access::get_meeting_for_chat(pool, input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn get_meeting_transcript(
    state: tauri::State<'_, ManagedState>,
    input: syntheo_agent_access::GetMeetingTranscriptInput,
) -> Result<syntheo_agent_access::TranscriptPage, String> {
    syntheo_agent_access::get_meeting_transcript(state.pool(), input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn get_recurring_meeting_history(
    state: tauri::State<'_, ManagedState>,
    input: syntheo_agent_access::GetRecurringMeetingHistoryInput,
) -> Result<syntheo_agent_access::MeetingPage, String> {
    syntheo_agent_access::get_recurring_meeting_history(state.pool(), input)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn execute(
    state: tauri::State<'_, ManagedState>,
    sql: String,
    params: Vec<serde_json::Value>,
) -> Result<Vec<serde_json::Value>, String> {
    state
        .execute(sql, params)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn execute_transaction(
    state: tauri::State<'_, ManagedState>,
    statements: Vec<TransactionStatement>,
) -> Result<Vec<u64>, String> {
    state
        .execute_transaction(statements)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn execute_proxy(
    state: tauri::State<'_, ManagedState>,
    sql: String,
    params: Vec<serde_json::Value>,
    method: String,
) -> Result<ExecuteProxyResult, String> {
    let method = method
        .parse::<syntheo_db_execute::ProxyQueryMethod>()
        .map_err(|error| error.to_string())?;
    state
        .execute_proxy(sql, params, method)
        .await
        .map(|result| ExecuteProxyResult { rows: result.rows })
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn subscribe<R: tauri::Runtime>(
    webview: tauri::Webview<R>,
    state: tauri::State<'_, ManagedState>,
    sql: String,
    params: Vec<serde_json::Value>,
    on_event: Channel<QueryEvent>,
) -> Result<syntheo_db_reactive::SubscriptionRegistration, String> {
    state
        .subscribe(sql, params, state.query_channel(webview.label(), on_event))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn unsubscribe(
    state: tauri::State<'_, ManagedState>,
    subscription_id: String,
) -> Result<(), String> {
    state
        .unsubscribe(&subscription_id)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
#[specta::specta]
pub(crate) fn get_startup_status(state: tauri::State<'_, ManagedState>) -> crate::StartupStatus {
    state.startup_status()
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn wait_until_ready(state: tauri::State<'_, ManagedState>) -> Result<(), String> {
    state
        .wait_until_ready()
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::meeting_for_chat;

    // Câblage du contexte du chat (issue 800) : la commande `get_meeting`
    // passe par `meeting_for_chat`, qui rend le Markdown corrigé (image de
    // bloc seule sur sa ligne) avec la source enregistrée, jamais
    // `attachment://` comme l'export MCP.
    #[tokio::test]
    async fn chat_context_gets_the_block_image_alone_with_its_stored_source() {
        let db = syntheo_db_core::Db::connect_memory_plain().await.unwrap();
        syntheo_db_app::prepare_schema(&db).await.unwrap();
        sqlx::query(
            "INSERT INTO sessions (id, title, started_at, owner_user_id)
             VALUES ('meeting-1', 'Revue', '2026-07-13', 'self-1')",
        )
        .execute(db.pool())
        .await
        .unwrap();
        let note = serde_json::json!({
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
        .to_string();
        sqlx::query(
            "INSERT INTO session_documents (id, session_id, kind, body_format, body, title)
             VALUES ('meeting-1', 'meeting-1', 'note', 'prosemirror_json', ?, 'Notes')",
        )
        .bind(&note)
        .execute(db.pool())
        .await
        .unwrap();

        let meeting = meeting_for_chat(
            db.pool(),
            syntheo_agent_access::GetMeetingInput {
                meeting_id: "meeting-1".to_string(),
            },
        )
        .await
        .unwrap();

        assert_eq!(
            meeting.note.unwrap().markdown,
            "Avant\n\n![Tableau](asset://localhost/tmp/capture.png)\n\nAprès"
        );
    }
}
