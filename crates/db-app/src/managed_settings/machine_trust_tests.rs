//! Issue 959 : la politique machine n'est appliquée que si l'administration
//! du poste tient le dossier et le fichier.

use super::machine_trust::*;

const READ_EXECUTE: u32 = 0x0012_00a9;
const FULL: u32 = 0x001f_01ff;
/// Droits des Utilisateurs sur un dossier créé sous `C:\ProgramData`
/// (WD, AD, WEA, WA : ajouter un fichier ou un sous-dossier).
const PROGRAMDATA_USERS_CREATE: u32 = 0x0000_0116;

fn allow(trusted: bool, mask: u32) -> AceView {
    AceView {
        kind: AceKind::Allow,
        trusted,
        mask,
        inherit_only: false,
    }
}

/// DACL posée par le .msi (issue 944) : SYSTEM et Administrateurs en contrôle
/// total, Utilisateurs en lecture.
fn msi_dacl() -> Vec<AceView> {
    vec![
        allow(true, FULL),
        allow(true, FULL),
        allow(false, READ_EXECUTE),
    ]
}

#[test]
fn msi_folder_and_file_are_accepted() {
    assert_eq!(
        windows_protected(true, Some(&msi_dacl()), Target::Dir),
        Ok(())
    );
    assert_eq!(
        windows_protected(true, Some(&msi_dacl()), Target::File),
        Ok(())
    );
}

#[test]
fn folder_made_by_an_elevated_administrator_is_accepted() {
    // Héritage de C:\ProgramData : Utilisateurs peuvent ajouter des entrées,
    // CREATOR OWNER seulement héritable.
    let dacl = [
        allow(true, FULL),
        allow(true, FULL),
        allow(false, READ_EXECUTE),
        allow(false, PROGRAMDATA_USERS_CREATE),
        AceView {
            inherit_only: true,
            ..allow(false, GENERIC_ALL_MASK)
        },
    ];
    assert_eq!(windows_protected(true, Some(&dacl), Target::Dir), Ok(()));
}

const GENERIC_ALL_MASK: u32 = 0x1000_0000;

#[test]
fn folder_or_file_owned_by_a_standard_user_is_refused() {
    assert!(windows_protected(false, Some(&msi_dacl()), Target::Dir).is_err());
    assert!(windows_protected(false, Some(&msi_dacl()), Target::File).is_err());
}

#[test]
fn file_writable_by_a_standard_user_is_refused() {
    let mut dacl = msi_dacl();
    dacl.push(allow(false, 0x0002));
    assert!(windows_protected(true, Some(&dacl), Target::File).is_err());
    // Créer un fichier dans un dossier n'est pas écrire dans ce fichier.
    let created = [allow(true, FULL), allow(false, PROGRAMDATA_USERS_CREATE)];
    assert!(windows_protected(true, Some(&created), Target::File).is_err());
}

#[test]
fn folder_where_a_standard_user_can_replace_entries_is_refused() {
    for mask in [0x0040, 0x0001_0000, 0x0004_0000, 0x0008_0000, FULL] {
        let mut dacl = msi_dacl();
        dacl.push(allow(false, mask));
        assert!(
            windows_protected(true, Some(&dacl), Target::Dir).is_err(),
            "mask {mask:#x}"
        );
    }
}

#[test]
fn null_dacl_and_unknown_entries_are_refused() {
    assert!(windows_protected(true, None, Target::File).is_err());
    let mut dacl = msi_dacl();
    dacl.push(AceView {
        kind: AceKind::Other,
        ..allow(false, READ_EXECUTE)
    });
    assert!(windows_protected(true, Some(&dacl), Target::Dir).is_err());
}

#[test]
fn deny_entries_and_empty_dacl_are_accepted() {
    let deny = [AceView {
        kind: AceKind::Deny,
        ..allow(false, FULL)
    }];
    assert_eq!(windows_protected(true, Some(&deny), Target::File), Ok(()));
    assert_eq!(windows_protected(true, Some(&[]), Target::File), Ok(()));
}

#[test]
fn trusted_sids_are_system_administrators_and_trustedinstaller() {
    assert!(is_trusted_sid("S-1-5-18"));
    assert!(is_trusted_sid("S-1-5-32-544"));
    assert!(is_trusted_sid(
        "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464"
    ));
    assert!(!is_trusted_sid("S-1-5-32-545"));
    assert!(!is_trusted_sid("S-1-5-21-1-2-3-1001"));
    assert!(!is_trusted_sid("S-1-1-0"));
}

#[test]
fn unix_root_owned_and_not_writable_by_others_is_accepted() {
    assert_eq!(unix_protected(0, 0, 0o40755, 0), Ok(()));
    assert_eq!(unix_protected(0, 0, 0o100644, 0), Ok(()));
    // Groupe root (wheel) en écriture : réservé à root.
    assert_eq!(unix_protected(0, 0, 0o100664, 0), Ok(()));
}

#[test]
fn unix_other_owner_or_shared_write_is_refused() {
    assert!(unix_protected(1000, 1000, 0o100644, 0).is_err());
    assert!(unix_protected(0, 0, 0o40777, 0).is_err());
    assert!(unix_protected(0, 1000, 0o100664, 0).is_err());
}

#[test]
fn only_a_single_hard_link_is_accepted() {
    assert_eq!(single_link(1), Ok(()));
    assert!(single_link(2).is_err());
}

// Issue 959, suite : le propriétaire de l'entrée elle-même (lien, jonction,
// fichier à la place du dossier, dossier à la place du fichier) décide avant
// tout refus. Celle d'un utilisateur est ignorée ; celle de l'administration
// est refusée, pour qu'elle voie l'erreur.
#[test]
fn unexpected_entry_of_a_standard_user_is_ignored() {
    assert!(matches!(
        entry_verdict(Ok(false), true),
        EntryVerdict::Ignore(_)
    ));
    assert!(matches!(
        entry_verdict(Ok(false), false),
        EntryVerdict::Ignore(_)
    ));
    assert!(matches!(
        entry_verdict(Err("owner unreadable"), true),
        EntryVerdict::Ignore("owner unreadable")
    ));
}

#[test]
fn unexpected_entry_of_the_administration_is_refused() {
    assert_eq!(entry_verdict(Ok(true), true), EntryVerdict::Refuse);
    assert_eq!(entry_verdict(Ok(true), false), EntryVerdict::Continue);
}
