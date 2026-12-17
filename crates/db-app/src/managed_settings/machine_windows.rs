//! Lecture des droits réels de la politique machine sous Windows (issue
//! 959) : propriétaire et DACL du dossier et du fichier, lus sur des handles
//! ouverts sans suivre les points de réanalyse, puis jugés par
//! `machine_trust`.

use std::ffi::c_void;
use std::fs::File;
use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
use std::os::windows::io::AsRawHandle;
use std::path::Path;

use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE, HLOCAL, LocalFree};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, GetSecurityInfo, SE_FILE_OBJECT,
};
use windows::Win32::Security::{
    ACCESS_ALLOWED_ACE, ACE_HEADER, ACL, DACL_SECURITY_INFORMATION, GetAce, INHERIT_ONLY_ACE,
    OWNER_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
};
use windows::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
use windows::core::PWSTR;

use super::machine_trust::{
    AceKind, AceView, Target, is_trusted_sid, single_link, windows_protected,
};

const READ_CONTROL: u32 = 0x0002_0000;
const FILE_READ_ATTRIBUTES: u32 = 0x0080;
const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
const ACCESS_ALLOWED_ACE_TYPE: u8 = 0;
const ACCESS_DENIED_ACE_TYPE: u8 = 1;

/// Propriétaire de l'entrée elle-même (lien, jonction, fichier ou dossier),
/// ouverte sans suivre de point de réanalyse.
pub(super) fn entry_owner_trusted(path: &Path) -> Result<bool, &'static str> {
    let handle = std::fs::OpenOptions::new()
        .access_mode(READ_CONTROL)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .map_err(|_| "owner unreadable")?;
    let mut owner = PSID::default();
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: `owner` pointe dans `descriptor`, libéré une seule fois après.
    let status = unsafe {
        GetSecurityInfo(
            raw(&handle),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            None,
            None,
            Some(&mut descriptor),
        )
    };
    if status != ERROR_SUCCESS {
        return Err("owner unreadable");
    }
    let trusted = sid_trusted(owner);
    // SAFETY: descripteur alloué par GetSecurityInfo, libéré une fois.
    unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
    trusted
}

/// Le dossier `Syntheo` : ouvert lui-même (pas sa cible), puis jugé.
pub(super) fn dir_protected(dir: &Path) -> Result<(), &'static str> {
    let handle = std::fs::OpenOptions::new()
        .access_mode(READ_CONTROL | FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(dir)
        .map_err(|_| "folder cannot be opened")?;
    let meta = handle.metadata().map_err(|_| "folder cannot be read")?;
    if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 || !meta.is_dir() {
        return Err("folder is a link");
    }
    protected(&handle, Target::Dir)
}

/// Le fichier déjà ouvert pour la lecture (son handle porte READ_CONTROL).
pub(super) fn file_protected(file: &File) -> Result<(), &'static str> {
    protected(file, Target::File)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: handle valide le temps de l'appel, structure possédée.
    unsafe { GetFileInformationByHandle(raw(file), &mut info) }
        .map_err(|_| "file information unreadable")?;
    single_link(u64::from(info.nNumberOfLinks))
}

fn raw(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

fn protected(file: &File, target: Target) -> Result<(), &'static str> {
    let mut owner = PSID::default();
    let mut dacl: *mut ACL = std::ptr::null_mut();
    let mut descriptor = PSECURITY_DESCRIPTOR::default();
    // SAFETY: les pointeurs rendus pointent dans `descriptor`, libéré une
    // seule fois ci-dessous, après leur dernier usage.
    let status = unsafe {
        GetSecurityInfo(
            raw(file),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION,
            Some(&mut owner),
            None,
            Some(&mut dacl),
            None,
            Some(&mut descriptor),
        )
    };
    if status != ERROR_SUCCESS {
        return Err("access control unreadable");
    }
    let verdict = judge(owner, dacl, target);
    // SAFETY: descripteur alloué par GetSecurityInfo, libéré une fois.
    unsafe { LocalFree(Some(HLOCAL(descriptor.0))) };
    verdict
}

fn judge(owner: PSID, dacl: *mut ACL, target: Target) -> Result<(), &'static str> {
    let owner_trusted = sid_trusted(owner)?;
    // DACL nulle : rendue telle quelle au prédicat, qui la refuse.
    let aces = if dacl.is_null() {
        None
    } else {
        Some(read_aces(dacl)?)
    };
    windows_protected(owner_trusted, aces.as_deref(), target)
}

fn sid_trusted(sid: PSID) -> Result<bool, &'static str> {
    let mut text = PWSTR::null();
    // SAFETY: SID valide (dans le descripteur) ; la chaîne rendue est copiée
    // puis libérée une seule fois avec LocalFree.
    unsafe { ConvertSidToStringSidW(sid, &mut text) }.map_err(|_| "owner unreadable")?;
    let value = unsafe { text.to_string() };
    unsafe { LocalFree(Some(HLOCAL(text.0.cast()))) };
    value
        .map(|value| is_trusted_sid(&value))
        .map_err(|_| "owner unreadable")
}

fn read_aces(dacl: *mut ACL) -> Result<Vec<AceView>, &'static str> {
    // SAFETY: DACL non nulle rendue par GetSecurityInfo, valide tant que le
    // descripteur n'est pas libéré.
    let count = unsafe { (*dacl).AceCount };
    let mut aces = Vec::with_capacity(usize::from(count));
    for index in 0..u32::from(count) {
        let mut ace: *mut c_void = std::ptr::null_mut();
        // SAFETY: index borné par AceCount ; l'entrée rendue est dans la DACL.
        unsafe { GetAce(dacl, index, &mut ace) }.map_err(|_| "access entry unreadable")?;
        let header = unsafe { *(ace as *const ACE_HEADER) };
        let inherit_only = u32::from(header.AceFlags) & INHERIT_ONLY_ACE.0 != 0;
        let kind = match header.AceType {
            ACCESS_ALLOWED_ACE_TYPE => AceKind::Allow,
            ACCESS_DENIED_ACE_TYPE => AceKind::Deny,
            _ => AceKind::Other,
        };
        let (mask, trusted) = if kind == AceKind::Other {
            (0, false)
        } else {
            // Entrée autorisée ou refusée : même disposition (en-tête,
            // masque, puis SID à la place de `SidStart`).
            let entry = ace as *const ACCESS_ALLOWED_ACE;
            let mask = unsafe { (*entry).Mask };
            let sid = PSID(unsafe { std::ptr::addr_of!((*entry).SidStart) } as *mut c_void);
            (mask, sid_trusted(sid)?)
        };
        aces.push(AceView {
            kind,
            trusted,
            mask,
            inherit_only,
        });
    }
    Ok(aces)
}
