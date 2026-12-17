//! Serveur imposé lu sans base ouverte (issue 919) : la commande qui dépose
//! la clé d'API ne range une clé que pour un serveur choisi par la politique.

use super::*;
use std::path::Path;

const STT: &str = r#"{"type":"stt","api_key":"","base_url":"https://transcription.exemple.fr/v1"}"#;
const LLM: &str = r#"{"type":"llm","api_key":"","base_url":"https://synthese.exemple.fr/v1"}"#;

fn write(path: &Path, settings: &str) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(
        path,
        format!(r#"{{"schema_version":1,"settings":{{{settings}}}}}"#),
    )
    .unwrap();
}

struct Dirs {
    _dir: tempfile::TempDir,
    profile: std::path::PathBuf,
    machine: std::path::PathBuf,
}

fn dirs() -> Dirs {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profil");
    std::fs::create_dir_all(&profile).unwrap();
    Dirs {
        machine: dir
            .path()
            .join("machine")
            .join("Syntheo")
            .join("managed_settings.json"),
        profile,
        _dir: dir,
    }
}

fn policy(d: &Dirs) -> ManagedPolicy {
    load_managed_policy_in_with(&d.profile, Some(&d.machine)).unwrap()
}

#[test]
fn no_policy_imposes_no_server() {
    let d = dirs();
    let p = policy(&d);
    assert_eq!(p.imposed_server(ServerKind::Llm), ImposedServer::None);
    assert_eq!(p.imposed_server(ServerKind::Stt), ImposedServer::None);
}

#[test]
fn profile_policy_imposes_the_summary_server_only() {
    let d = dirs();
    write(
        &d.profile.join("managed_settings.json"),
        &format!(r#""llm:custom":{LLM}"#),
    );
    let p = policy(&d);
    assert_eq!(
        p.imposed_server(ServerKind::Llm),
        ImposedServer::One("custom".into())
    );
    assert_eq!(p.imposed_server(ServerKind::Stt), ImposedServer::None);
}

#[test]
fn machine_policy_wins_over_the_profile() {
    let d = dirs();
    write(
        &d.profile.join("managed_settings.json"),
        &format!(r#""llm:custom":{LLM}"#),
    );
    write(&d.machine, &format!(r#""stt:nvidia":{STT}"#));
    let p = policy(&d);
    assert_eq!(p.imposed_server(ServerKind::Llm), ImposedServer::None);
    assert_eq!(
        p.imposed_server(ServerKind::Stt),
        ImposedServer::One("nvidia".into())
    );
}

#[test]
fn several_transcription_servers_need_the_current_one() {
    let d = dirs();
    let path = d.profile.join("managed_settings.json");
    write(&path, &format!(r#""stt:openai":{STT},"stt:nvidia":{STT}"#));
    assert_eq!(
        policy(&d).imposed_server(ServerKind::Stt),
        ImposedServer::Ambiguous
    );
    write(
        &path,
        &format!(r#""current_stt_provider":"openai","stt:openai":{STT},"stt:nvidia":{STT}"#),
    );
    assert_eq!(
        policy(&d).imposed_server(ServerKind::Stt),
        ImposedServer::One("openai".into())
    );
}

#[test]
fn a_malformed_policy_is_an_error() {
    let d = dirs();
    std::fs::write(d.profile.join("managed_settings.json"), "pas du json").unwrap();
    assert!(load_managed_policy_in_with(&d.profile, Some(&d.machine)).is_err());
}
