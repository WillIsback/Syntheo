//! Arguments de l'installeur `.msi` (issue 915), traités avant Tauri : aucune
//! fenêtre, aucun WebView2, aucun verrou. Le message part sur la sortie
//! (journal de l'installeur), une erreur sur stderr avec un code non nul.

use std::ffi::OsString;
use std::path::PathBuf;

#[derive(Debug, PartialEq, Eq)]
enum Command {
    Install(Option<PathBuf>),
    Remove,
}

/// `None` : lancement ordinaire de l'application.
fn parse(mut args: impl Iterator<Item = OsString>) -> Option<Result<Command, String>> {
    let first = args.next()?;
    let command = match first.to_str()? {
        "--install-machine-policy" => {
            let source = args.next().filter(|s| !s.is_empty()).map(PathBuf::from);
            Command::Install(source)
        }
        "--remove-machine-policy" => Command::Remove,
        _ => return None,
    };
    if args.next().is_some() {
        return Some(Err(format!(
            "{}: unexpected extra argument",
            first.to_string_lossy()
        )));
    }
    Some(Ok(command))
}

fn execute(command: Command) -> Result<String, String> {
    use syntheo_db_app::install::{
        FolderOutcome, RemoveOutcome, install_machine_policy, remove_machine_policy,
    };
    match command {
        Command::Install(source) => {
            let outcome = install_machine_policy(source.as_deref())?;
            let folder = match outcome.folder {
                FolderOutcome::Created => "machine policy folder created".to_string(),
                FolderOutcome::Kept => "machine policy folder kept".to_string(),
                FolderOutcome::ReplacedUntrusted(aside) => format!(
                    "untrusted machine policy folder moved to {}, new folder created",
                    aside.display()
                ),
            };
            let policy = if outcome.policy_written {
                "policy installed"
            } else {
                "existing policy left unchanged"
            };
            Ok(format!("{folder}; {policy}"))
        }
        Command::Remove => Ok(match remove_machine_policy()? {
            RemoveOutcome::Removed => "machine policy folder removed",
            RemoveOutcome::Absent => "no machine policy folder",
            RemoveOutcome::LeftUntrusted => "machine policy folder is not ours: left in place",
        }
        .to_string()),
    }
}

/// Code de sortie quand l'installeur a lancé l'exécutable pour la politique.
pub fn run_if_requested() -> Option<i32> {
    let command = parse(std::env::args_os().skip(1))?;
    let result = command.and_then(execute);
    Some(match result {
        Ok(message) => {
            println!("{message}");
            0
        }
        Err(message) => {
            eprintln!("{message}");
            1
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> impl Iterator<Item = OsString> {
        list.iter()
            .map(OsString::from)
            .collect::<Vec<_>>()
            .into_iter()
    }

    #[test]
    fn ordinary_launches_are_left_alone() {
        assert_eq!(parse(args(&[])), None);
        assert_eq!(parse(args(&["syntheo://open"])), None);
        assert_eq!(parse(args(&["--install-machine-policyx"])), None);
    }

    #[test]
    fn install_takes_an_optional_file() {
        assert_eq!(
            parse(args(&[
                "--install-machine-policy",
                r"\\serveur\partage\p.json"
            ])),
            Some(Ok(Command::Install(Some(PathBuf::from(
                r"\\serveur\partage\p.json"
            )))))
        );
        // POLICY_FILE absent : l'installeur passe une chaîne vide.
        assert_eq!(
            parse(args(&["--install-machine-policy", ""])),
            Some(Ok(Command::Install(None)))
        );
        assert_eq!(
            parse(args(&["--install-machine-policy"])),
            Some(Ok(Command::Install(None)))
        );
    }

    #[test]
    fn remove_takes_nothing_more() {
        assert_eq!(
            parse(args(&["--remove-machine-policy"])),
            Some(Ok(Command::Remove))
        );
        assert!(matches!(
            parse(args(&["--remove-machine-policy", "x"])),
            Some(Err(_))
        ));
    }
}
