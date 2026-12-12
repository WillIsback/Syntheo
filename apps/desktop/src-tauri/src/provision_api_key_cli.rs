//! `--provision-api-key synthesis|transcription` (issue 919) : le script de la
//! DSI, lancé dans la session de l'utilisateur, dépose la clé d'API du
//! serveur imposé par la politique d'administration. Traité avant Tauri :
//! aucune fenêtre, aucun runtime, aucun verrou. La clé se lit sur l'entrée
//! standard seulement (un argument se verrait dans la liste des processus) et
//! se range comme la saisie dans l'application : `plugins/store2`, même
//! service, même compte, même découpage. Elle n'est jamais écrite sur la
//! sortie, l'erreur ni un journal.

use std::ffi::OsString;
use std::io::{Read, Write};

use syntheo_db_app::{ImposedServer, ServerKind};

const FLAG: &str = "--provision-api-key";

/// Portée des clés d'API des fournisseurs (`PROVIDER_SECRET_SCOPE` de
/// providers-storage.ts) ; la clé y est `<type>:<id>` (`providerRowId`).
const SECRET_SCOPE: &str = "ai-provider-api-keys";

/// Bien au-delà d'une clé d'API ; protège d'une entrée sans fin.
const MAX_KEY_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Category {
    Synthesis,
    Transcription,
}

impl Category {
    fn kind(self) -> ServerKind {
        match self {
            Category::Synthesis => ServerKind::Llm,
            Category::Transcription => ServerKind::Stt,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Category::Synthesis => "synthesis",
            Category::Transcription => "transcription",
        }
    }

    fn prefix(self) -> &'static str {
        match self {
            Category::Synthesis => "llm",
            Category::Transcription => "stt",
        }
    }
}

/// `None` : lancement ordinaire de l'application.
fn parse(mut args: impl Iterator<Item = OsString>) -> Option<Result<Category, String>> {
    if args.next()?.to_str()? != FLAG {
        return None;
    }
    let category = match args.next().as_ref().and_then(|a| a.to_str()) {
        Some("synthesis") => Category::Synthesis,
        Some("transcription") => Category::Transcription,
        _ => {
            return Some(Err(format!(
                "{FLAG}: expected `synthesis` or `transcription`; the key is read on standard input"
            )));
        }
    };
    // Rien d'autre : surtout pas la clé, qui serait recopiée dans le message.
    if args.next().is_some() {
        return Some(Err(format!(
            "{FLAG}: unexpected extra argument; pass the key on standard input, never as an argument"
        )));
    }
    Some(Ok(category))
}

/// Ce que retire le `trim()` de l'interface, plus une marque d'ordre des
/// octets qu'ajoute parfois PowerShell.
fn trimmed(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

fn read_key(input: impl Read) -> Result<String, String> {
    let mut bytes = Vec::new();
    input
        .take(MAX_KEY_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read standard input: {}", e.kind()))?;
    if bytes.len() > MAX_KEY_BYTES {
        return Err("API key on standard input is too long".to_string());
    }
    let text = String::from_utf8(bytes)
        .map_err(|_| "API key on standard input is not UTF-8".to_string())?;
    let key = text.trim_matches(trimmed);
    if key.is_empty() {
        return Err("no API key on standard input".to_string());
    }
    if key.chars().any(char::is_control) {
        return Err("API key on standard input must be a single line".to_string());
    }
    Ok(key.to_string())
}

/// Range la clé lue sur `input` pour le serveur `imposed`, par `store(clé
/// du trousseau, valeur)`. Le message rendu ne contient jamais la clé.
fn provision(
    category: Category,
    imposed: ImposedServer,
    input: impl Read,
    store: impl FnOnce(&str, &str) -> Result<(), String>,
) -> Result<String, String> {
    let prefix = category.prefix();
    let provider = match imposed {
        ImposedServer::One(provider) => provider,
        ImposedServer::None => {
            return Err(format!(
                "refused: the administration policy imposes no {} server ({prefix}:<id>); \
                 an API key is only provisioned for an imposed server",
                category.name()
            ));
        }
        ImposedServer::Ambiguous => {
            return Err(format!(
                "refused: the administration policy imposes several {} servers and \
                 current_{prefix}_provider names none of them",
                category.name()
            ));
        }
    };
    let key = read_key(input)?;
    let account = format!("{prefix}:{provider}");
    store(&account, &key).map_err(|e| {
        format!(
            "cannot store the API key: {}",
            e.replace(key.as_str(), "[redacted]")
        )
    })?;
    Ok(format!(
        "API key stored for the imposed {} server ({account})",
        category.name()
    ))
}

/// Écrit le message (sortie si réussite, erreur sinon) et rend le code de
/// sortie.
fn report(result: Result<String, String>, out: &mut impl Write, err: &mut impl Write) -> i32 {
    match result {
        Ok(message) => {
            let _ = writeln!(out, "{message}");
            0
        }
        Err(message) => {
            let _ = writeln!(err, "{message}");
            1
        }
    }
}

/// Code de sortie quand la commande est demandée. `identifier` est celui de
/// l'application (`tauri.conf.json`) : il nomme le service du trousseau et
/// le dossier du profil, comme pour l'application qui contient ce binaire.
pub fn run_if_requested(identifier: &str) -> Option<i32> {
    let command = parse(std::env::args_os().skip(1))?;
    let result = command.and_then(|category| {
        let profile = crate::db::desktop_db_dir(identifier)
            .ok_or_else(|| "application data directory is unavailable".to_string())?;
        let policy = syntheo_db_app::load_managed_policy_in(&profile)
            .map_err(|e| format!("administration policy unreadable: {e}"))?;
        provision(
            category,
            policy.imposed_server(category.kind()),
            std::io::stdin().lock(),
            |key, value| {
                tauri_plugin_store2::write_secret_for_identifier(
                    identifier,
                    SECRET_SCOPE,
                    key,
                    value,
                )
            },
        )
    });
    Some(report(
        result,
        &mut std::io::stdout().lock(),
        &mut std::io::stderr().lock(),
    ))
}

#[cfg(test)]
mod tests;
