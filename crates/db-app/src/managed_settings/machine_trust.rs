//! Qui peut avoir posé la politique machine (issue 959). Elle ne s'applique
//! que si le dossier et le fichier sont tenus par l'administration du poste ;
//! sinon elle est ignorée, comme absente : un utilisateur ne doit ni imposer
//! un serveur aux autres comptes, ni bloquer leur démarrage.
//!
//! Prédicats purs, testés sur toutes les plateformes ; la lecture des droits
//! réels est dans `machine.rs` (Unix) et `machine_windows.rs`.

/// Propriétaires admis sous Windows : SYSTEM, Administrateurs, TrustedInstaller.
#[cfg(any(windows, test))]
pub(super) const TRUSTED_SIDS: [&str; 3] = [
    "S-1-5-18",
    "S-1-5-32-544",
    "S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464",
];

#[cfg(any(windows, test))]
pub(super) fn is_trusted_sid(sid: &str) -> bool {
    TRUSTED_SIDS.contains(&sid)
}

#[cfg(any(windows, test))]
const FILE_WRITE_DATA: u32 = 0x0002;
#[cfg(any(windows, test))]
const FILE_APPEND_DATA: u32 = 0x0004;
#[cfg(any(windows, test))]
const FILE_DELETE_CHILD: u32 = 0x0040;
#[cfg(any(windows, test))]
const DELETE: u32 = 0x0001_0000;
#[cfg(any(windows, test))]
const WRITE_DAC: u32 = 0x0004_0000;
#[cfg(any(windows, test))]
const WRITE_OWNER: u32 = 0x0008_0000;
#[cfg(any(windows, test))]
const MAXIMUM_ALLOWED: u32 = 0x0200_0000;
#[cfg(any(windows, test))]
const GENERIC_ALL: u32 = 0x1000_0000;
#[cfg(any(windows, test))]
const GENERIC_WRITE: u32 = 0x4000_0000;

/// Droits qui laissent changer le contenu du fichier ou ses protections.
#[cfg(any(windows, test))]
const FILE_WRITE_RIGHTS: u32 = FILE_WRITE_DATA
    | FILE_APPEND_DATA
    | DELETE
    | WRITE_DAC
    | WRITE_OWNER
    | MAXIMUM_ALLOWED
    | GENERIC_ALL
    | GENERIC_WRITE;

/// Droits qui laissent remplacer le fichier du dossier ou changer ses
/// protections. Ajouter un fichier ou un sous-dossier n'en fait pas partie :
/// un dossier créé à la main sous `C:\ProgramData`, même par un
/// administrateur, hérite de ce droit pour les Utilisateurs. Le dossier du
/// .msi n'en hérite pas : sa DACL est protégée et les Utilisateurs n'y ont
/// que la lecture. Un fichier ajouté appartient à son auteur : s'il n'est
/// pas administrateur, son propre contrôle le fait ignorer comme absent.
#[cfg(any(windows, test))]
const DIR_WRITE_RIGHTS: u32 = FILE_DELETE_CHILD
    | DELETE
    | WRITE_DAC
    | WRITE_OWNER
    | MAXIMUM_ALLOWED
    | GENERIC_ALL
    | GENERIC_WRITE;

#[cfg(any(windows, test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AceKind {
    Allow,
    Deny,
    /// Entrée d'un autre type (objet, rappel…), que l'on ne lit pas.
    Other,
}

#[cfg(any(windows, test))]
/// Une entrée de la DACL, réduite à ce que le contrôle regarde.
#[derive(Clone, Copy, Debug)]
pub(super) struct AceView {
    pub kind: AceKind,
    pub trusted: bool,
    pub mask: u32,
    /// Héritable seulement : ne s'applique pas à l'objet lui-même.
    pub inherit_only: bool,
}

#[cfg(any(windows, test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Target {
    Dir,
    File,
}

#[cfg(any(windows, test))]
/// Contrôle Windows : propriétaire admis, DACL présente, et aucune entrée
/// qui donne à un autre principal un droit d'écriture sur l'objet. `Err`
/// porte la raison écrite dans le journal.
pub(super) fn windows_protected(
    owner_trusted: bool,
    dacl: Option<&[AceView]>,
    target: Target,
) -> Result<(), &'static str> {
    if !owner_trusted {
        return Err("owner is not an administrator");
    }
    // DACL nulle : tout le monde a tous les droits.
    let Some(dacl) = dacl else {
        return Err("no access control list");
    };
    let rights = match target {
        Target::Dir => DIR_WRITE_RIGHTS,
        Target::File => FILE_WRITE_RIGHTS,
    };
    for ace in dacl {
        if ace.inherit_only {
            continue;
        }
        match ace.kind {
            AceKind::Deny => {}
            AceKind::Allow if ace.trusted || ace.mask & rights == 0 => {}
            AceKind::Allow => return Err("writable by a non-administrator"),
            AceKind::Other => return Err("unsupported access entry"),
        }
    }
    Ok(())
}

#[cfg(any(unix, test))]
/// Contrôle Unix : propriétaire root (ou `trusted_uid` dans les tests), pas
/// d'écriture pour les autres, ni pour le groupe sauf le groupe 0.
pub(super) fn unix_protected(
    uid: u32,
    gid: u32,
    mode: u32,
    trusted_uid: u32,
) -> Result<(), &'static str> {
    if uid != trusted_uid {
        return Err("owner is not root");
    }
    if mode & 0o002 != 0 {
        return Err("writable by other users");
    }
    if mode & 0o020 != 0 && gid != 0 {
        return Err("writable by a non-root group");
    }
    Ok(())
}

/// Un fichier à plusieurs liens physiques peut être le contenu d'un autre
/// fichier, posé là sans droit sur lui.
pub(super) fn single_link(links: u64) -> Result<(), &'static str> {
    if links == 1 {
        Ok(())
    } else {
        Err("file has several hard links")
    }
}

/// Suite à donner à une entrée du chemin (dossier `Syntheo` ou fichier), selon
/// son propre propriétaire, lu sans suivre de lien.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum EntryVerdict {
    Continue,
    Ignore(&'static str),
    Refuse,
}

/// `owner` : l'entrée appartient à l'administration (SYSTEM, Administrateurs,
/// TrustedInstaller ; root sous Unix). `unexpected` : lien, jonction, ou
/// entrée d'un autre type que prévu. Une entrée d'un autre compte est
/// ignorée, quelle qu'elle soit : il ne doit pas bloquer les autres comptes.
/// Une entrée inattendue de l'administration est refusée : elle seule a pu
/// la poser, et doit voir l'erreur.
pub(super) fn entry_verdict(owner: Result<bool, &'static str>, unexpected: bool) -> EntryVerdict {
    match owner {
        Err(reason) => EntryVerdict::Ignore(reason),
        Ok(false) if unexpected => {
            EntryVerdict::Ignore("link or unexpected entry not owned by an administrator")
        }
        Ok(false) => EntryVerdict::Ignore("owner is not an administrator"),
        Ok(true) if unexpected => EntryVerdict::Refuse,
        Ok(true) => EntryVerdict::Continue,
    }
}
