use super::{
    MAX_EVENT_SUBSCRIPTIONS, PendingResults, can_register_event_subscription, event_handler_id,
    invoke_script, send_reply, send_reply_with_timeout, try_send_event,
};

#[test]
fn reads_tauri_event_id_for_unlisten_requests() {
    assert_eq!(event_handler_id(&serde_json::json!({ "eventId": 42 })), 42);
    assert_eq!(event_handler_id(&serde_json::json!({ "handler": 43 })), 43);
}

#[tokio::test]
async fn signals_connection_close_instead_of_dropping_an_event_silently() {
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    let (overflow_tx, overflow_rx) = tokio::sync::watch::channel(false);

    assert!(try_send_event(&tx, &overflow_tx, "first".to_string()));
    assert!(!try_send_event(&tx, &overflow_tx, "second".to_string()));
    assert!(*overflow_rx.borrow());
    assert_eq!(rx.recv().await.as_deref(), Some("first"));
}

#[tokio::test]
async fn replies_wait_for_capacity_instead_of_being_dropped() {
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    let (overflow_tx, overflow_rx) = tokio::sync::watch::channel(false);
    assert!(try_send_event(&tx, &overflow_tx, "event".to_string()));

    let reply_tx = tx.clone();
    let reply_overflow_tx = overflow_tx.clone();
    let reply = tokio::spawn(async move {
        send_reply(&reply_tx, &reply_overflow_tx, "reply".to_string()).await
    });
    tokio::task::yield_now().await;
    assert!(!reply.is_finished());

    assert_eq!(rx.recv().await.as_deref(), Some("event"));
    assert!(reply.await.unwrap());
    assert!(!*overflow_rx.borrow());
    assert_eq!(rx.recv().await.as_deref(), Some("reply"));
}

#[tokio::test]
async fn reply_timeout_signals_connection_close() {
    let (tx, _rx) = tokio::sync::mpsc::channel(1);
    tx.send("first".to_string()).await.unwrap();
    let (overflow_tx, overflow_rx) = tokio::sync::watch::channel(false);

    assert!(
        !send_reply_with_timeout(
            &tx,
            &overflow_tx,
            "reply".to_string(),
            std::time::Duration::from_millis(25),
        )
        .await
    );
    assert!(*overflow_rx.borrow());
}

#[tokio::test]
async fn pending_results_use_server_unique_internal_ids() {
    let pending = PendingResults::default();
    let (first_tx, first_rx) = tokio::sync::oneshot::channel();
    let (second_tx, second_rx) = tokio::sync::oneshot::channel();

    let first_id = pending.register(first_tx).await;
    let second_id = pending.clone().register(second_tx).await;

    assert_ne!(first_id, second_id);
    pending
        .take(first_id)
        .await
        .unwrap()
        .send(serde_json::json!(1))
        .unwrap();
    pending
        .take(second_id)
        .await
        .unwrap()
        .send(serde_json::json!(2))
        .unwrap();
    assert_eq!(first_rx.await.unwrap(), serde_json::json!(1));
    assert_eq!(second_rx.await.unwrap(), serde_json::json!(2));
}

#[test]
fn event_subscription_limit_allows_replacements_but_rejects_growth() {
    assert!(can_register_event_subscription(
        MAX_EVENT_SUBSCRIPTIONS,
        true
    ));
    assert!(!can_register_event_subscription(
        MAX_EVENT_SUBSCRIPTIONS,
        false
    ));
}

// Issue 645 : commandes jamais transmises par le relay.
// Issue 664 : liste d'autorisation. Une commande absente est refusée,
// qu'elle soit dangereuse ou simplement inconnue.
#[test]
fn only_listed_commands_pass_the_relay() {
    let none = serde_json::json!({});
    for cmd in [
        "plugin:local-api|run_automation_command",
        "plugin:store2|get_secret",
        "plugin:opener2|open_path",
        "plugin:export|export_text",
        "plugin:dictation|insert_text",
        "plugin:detect|send_meeting_chat_message",
        "install_agent_skill",
        "plugin:mesure|measure",
        "plugin:transcription|on_device_commission",
        "plugin:transcription|on_device_cancel_commission",
        // Inconnues : jamais transmises.
        "plugin:shell|execute",
        "plugin:fs|write_file",
        "plugin:relay|relay_result",
        "plugin:process|exit",
        "plugin:clipboard-manager|read_text",
        "made_up_command",
    ] {
        assert!(super::is_denied_command(cmd, &none), "{cmd}");
    }
    for cmd in [
        "plugin:db|execute",
        "plugin:store2|get_str",
        "plugin:event|listen",
        "plugin:event|unlisten",
        "plugin:window|set_title",
        "plugin:process|restart",
        "get_pinned_tabs",
    ] {
        assert!(!super::is_denied_command(cmd, &none), "{cmd}");
    }
}

// Issue 807 : « Imprimer… » passe par le relay avec l'identifiant de session.
// Depuis la trame brute du navigateur jusqu'au script évalué, les arguments
// doivent arriver à la commande à l'identique : on relit l'objet passé à
// `invoke` dans le script et on le compare à l'envoi, y compris avec des
// caractères qui casseraient un script mal échappé.
#[test]
fn print_pdf_args_reach_the_command_unchanged() {
    let frame = serde_json::json!({
        "id": 3,
        "cmd": "plugin:export|print_pdf",
        "args": {
            "input": {
                "enhancedMd": "![a](attachment://a%20b.png \"char-editor-width=40\")\n</script>\u{2028}`${x}`",
                "memoMd": null,
            },
            "sessionId": "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c",
        },
    })
    .to_string();
    let request: super::InvokeRequest = serde_json::from_str(&frame).unwrap();
    assert!(!super::is_denied_command(&request.cmd, &request.args));

    let script = invoke_script(&request.cmd, &request.args, 7);
    let call = "window.__TAURI_INTERNALS__.invoke(\"plugin:export|print_pdf\", ";
    let start = script.find(call).expect("command call") + call.len();
    let end = start + script[start..].find(");\n").expect("end of the call");
    let sent: serde_json::Value = serde_json::from_str(&script[start..end]).unwrap();
    assert_eq!(sent, request.args);
    assert_eq!(sent["sessionId"], "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c");
    // Le résultat revient sous l'identifiant interne, pas celui du navigateur.
    assert!(script.contains("id: 7, ok: true"), "{script}");
}

// L'export vers un chemin choisi reste hors du relay, même avec une session.
#[test]
fn export_with_a_session_stays_refused() {
    let args = serde_json::json!({
        "path": "/tmp/a.pdf",
        "input": { "enhancedMd": "", "memoMd": null },
        "sessionId": "0b8c2a7e-3f4d-4e5a-9b6c-7d8e9f0a1b2c",
    });
    assert!(super::is_denied_command("plugin:export|export", &args));
}

// Contre-visite de l'issue 645 : `open_url` avec `openWith` lançait le
// programme de son choix. Sans `openWith`, l'adresse s'ouvre normalement.
#[test]
fn open_url_passes_only_without_a_chosen_program() {
    let cmd = "plugin:opener2|open_url";
    assert!(!super::is_denied_command(
        cmd,
        &serde_json::json!({ "url": "https://exemple.fr" })
    ));
    assert!(!super::is_denied_command(
        cmd,
        &serde_json::json!({ "url": "https://exemple.fr", "openWith": null })
    ));
    for args in [
        serde_json::json!({ "url": "/tmp/x.sh", "openWith": "sh" }),
        serde_json::json!({ "url": "/tmp/x.sh", "open_with": "sh" }),
    ] {
        assert!(super::is_denied_command(cmd, &args), "{args}");
    }
}

/// Commandes appelées par `TAURI_INVOKE("…")` et par la forme à type
/// explicite `TAURI_INVOKE<…>("…")` (issue 903), types imbriqués compris.
fn invoked_commands(text: &str) -> Vec<String> {
    let mut commands = Vec::new();
    for part in text.split("TAURI_INVOKE").skip(1) {
        let mut rest = part;
        if rest.starts_with('<') {
            let mut depth = 0usize;
            let mut end = None;
            for (index, ch) in rest.char_indices() {
                match ch {
                    '<' => depth += 1,
                    '>' => {
                        depth -= 1;
                        if depth == 0 {
                            end = Some(index + 1);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            let Some(end) = end else { continue };
            rest = &rest[end..];
        }
        if let Some(call) = rest.strip_prefix("(\"")
            && let Some(command) = call.split('"').next()
        {
            commands.push(command.to_string());
        }
    }
    commands
}

#[test]
fn invoked_commands_reads_both_binding_forms() {
    let text = r#"
        a: () => __TAURI_INVOKE("plain"),
        b: (k: string) => __TAURI_INVOKE<string>("typed", { k }),
        c: () => __TAURI_INVOKE<Result<Array<{ a: Map<string, number> }>, E>>("nested"),
        d: () => __TAURI_INVOKE<Foo>(name),
    "#;
    assert_eq!(invoked_commands(text), ["plain", "typed", "nested"]);
}

// Chaque commande des liaisons générées est classée : autorisée ou exclue
// avec sa raison. Une commande nouvelle sans décision fait échouer ce test.
#[test]
fn every_bound_command_is_allowed_or_excluded() {
    use crate::allowlist::{ALLOWED_COMMANDS, EXCLUDED_COMMANDS};
    use std::collections::BTreeSet;

    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut files = vec![root.join("apps/desktop/src/types/tauri.gen.ts")];
    for plugin in std::fs::read_dir(root.join("plugins")).unwrap() {
        let bindings = plugin.unwrap().path().join("js/bindings.gen.ts");
        if bindings.exists() {
            files.push(bindings);
        }
    }
    let mut bound = BTreeSet::new();
    for file in files {
        let text = std::fs::read_to_string(&file).unwrap();
        bound.extend(invoked_commands(&text));
    }
    assert!(bound.len() > 200, "{} commandes lues", bound.len());

    let excluded: BTreeSet<String> = EXCLUDED_COMMANDS
        .iter()
        .map(|(cmd, _)| cmd.to_string())
        .collect();
    let allowed: BTreeSet<String> = ALLOWED_COMMANDS
        .iter()
        .filter(|cmd| {
            !cmd.starts_with("plugin:process|") && !cmd.starts_with("plugin:clipboard-manager|")
        })
        .map(|cmd| cmd.to_string())
        .collect();
    assert!(allowed.is_disjoint(&excluded));
    let classified: BTreeSet<String> = allowed.union(&excluded).cloned().collect();
    let unclassified: Vec<_> = bound.difference(&classified).collect();
    let stale: Vec<_> = classified.difference(&bound).collect();
    assert!(
        unclassified.is_empty(),
        "à classer dans allowlist.rs : {unclassified:?}"
    );
    assert!(
        stale.is_empty(),
        "commandes disparues des liaisons : {stale:?}"
    );
}
