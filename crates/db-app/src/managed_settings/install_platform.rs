//! Droits du dossier de la politique machine, propres à chaque système
//! (issue 915). Sous Windows, le dossier est ouvert sans suivre de point de
//! réanalyse, et le propriétaire comme les droits se lisent et s'écrivent sur
//! ce handle : rien ne peut être échangé entre la vérification et l'écriture.

use super::install::DirOps;

#[cfg(windows)]
pub const OPS: DirOps = DirOps {
    create: windows_impl::create,
    secure_if_trusted: windows_impl::secure_if_trusted,
    is_trusted: windows_impl::is_trusted,
};

#[cfg(unix)]
pub const OPS: DirOps = DirOps {
    create: unix_impl::create,
    secure_if_trusted: unix_impl::secure_if_trusted,
    is_trusted: unix_impl::is_trusted,
};

#[cfg(unix)]
mod unix_impl {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    use std::path::Path;

    pub fn create(path: &Path) -> std::io::Result<()> {
        std::fs::create_dir(path)?;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
    }

    pub fn is_trusted(path: &Path) -> std::io::Result<bool> {
        let meta = std::fs::symlink_metadata(path)?;
        Ok(!meta.file_type().is_symlink() && meta.is_dir() && meta.uid() == 0)
    }

    pub fn secure_if_trusted(path: &Path) -> std::io::Result<bool> {
        if !is_trusted(path)? {
            return Ok(false);
        }
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))?;
        Ok(true)
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod windows_impl {
    use std::path::Path;

    use windows::Win32::Foundation::{CloseHandle, HANDLE, HLOCAL, LocalFree};
    use windows::Win32::Security::Authorization::{
        ConvertStringSecurityDescriptorToSecurityDescriptorW, GetSecurityInfo, SDDL_REVISION_1,
        SE_FILE_OBJECT, SetSecurityInfo,
    };
    use windows::Win32::Security::{
        ACL, DACL_SECURITY_INFORMATION, GetSecurityDescriptorDacl, IsWellKnownSid,
        OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
        PSID, SECURITY_ATTRIBUTES, WinBuiltinAdministratorsSid, WinLocalSystemSid,
    };
    use windows::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, CreateDirectoryW, CreateFileW, FILE_ATTRIBUTE_DIRECTORY,
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
        FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, GetFileInformationByHandle,
        OPEN_EXISTING, READ_CONTROL, WRITE_DAC,
    };
    use windows::core::HSTRING;

    /// Pas d'héritage ; contrôle total pour SYSTEM et Administrateurs, lecture
    /// et exécution pour les utilisateurs, propagés aux fichiers et dossiers.
    /// Le propriétaire est celui du jeton de l'installeur : SYSTEM (constaté
    /// sous Windows, issue 944). `trusted` accepte SYSTEM comme Administrateurs.
    const SDDL: &str = "D:PAI(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)(A;OICI;0x1200a9;;;BU)";

    fn os(e: windows::core::Error) -> std::io::Error {
        std::io::Error::from_raw_os_error(e.code().0 & 0xFFFF)
    }

    struct Descriptor(PSECURITY_DESCRIPTOR);

    impl Descriptor {
        fn ours() -> std::io::Result<Self> {
            let mut sd = PSECURITY_DESCRIPTOR::default();
            // SAFETY: chaîne SDDL constante ; le descripteur rendu est libéré
            // une seule fois par Drop.
            unsafe {
                ConvertStringSecurityDescriptorToSecurityDescriptorW(
                    &HSTRING::from(SDDL),
                    SDDL_REVISION_1,
                    &mut sd,
                    None,
                )
            }
            .map_err(os)?;
            Ok(Self(sd))
        }

        fn dacl(&self) -> std::io::Result<*mut ACL> {
            let mut present = false.into();
            let mut defaulted = false.into();
            let mut dacl: *mut ACL = std::ptr::null_mut();
            // SAFETY: descripteur valide tant que `self` vit.
            unsafe { GetSecurityDescriptorDacl(self.0, &mut present, &mut dacl, &mut defaulted) }
                .map_err(os)?;
            Ok(dacl)
        }
    }

    impl Drop for Descriptor {
        fn drop(&mut self) {
            // SAFETY: alloué par ConvertStringSecurityDescriptorToSecurityDescriptorW.
            unsafe { LocalFree(Some(HLOCAL(self.0.0))) };
        }
    }

    struct Handle(HANDLE);

    impl Drop for Handle {
        fn drop(&mut self) {
            // SAFETY: handle ouvert par CreateFileW, fermé une seule fois.
            let _ = unsafe { CloseHandle(self.0) };
        }
    }

    /// Le dossier lui-même, jamais la cible d'un point de réanalyse.
    fn open_dir(path: &Path, access: u32) -> std::io::Result<Handle> {
        // SAFETY: appel documenté ; le handle est fermé par Drop.
        let handle = unsafe {
            CreateFileW(
                &HSTRING::from(path.as_os_str()),
                access,
                FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                None,
            )
        }
        .map_err(os)?;
        Ok(Handle(handle))
    }

    /// Dossier ordinaire dont le propriétaire est Administrateurs ou SYSTEM.
    fn trusted(handle: &Handle) -> std::io::Result<bool> {
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: handle valide, structure possédée.
        unsafe { GetFileInformationByHandle(handle.0, &mut info) }.map_err(os)?;
        if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY.0 == 0
        {
            return Ok(false);
        }
        let mut owner = PSID::default();
        let mut sd = PSECURITY_DESCRIPTOR::default();
        // SAFETY: handle valide ; `owner` pointe dans `sd`, libéré ensuite.
        let status = unsafe {
            GetSecurityInfo(
                handle.0,
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION,
                Some(&mut owner),
                None,
                None,
                None,
                Some(&mut sd),
            )
        };
        if status.is_err() {
            return Err(std::io::Error::from_raw_os_error(status.0 as i32));
        }
        // SAFETY: `owner` est valide tant que `sd` n'est pas libéré.
        let ours = unsafe {
            IsWellKnownSid(owner, WinBuiltinAdministratorsSid).as_bool()
                || IsWellKnownSid(owner, WinLocalSystemSid).as_bool()
        };
        // SAFETY: alloué par GetSecurityInfo.
        unsafe { LocalFree(Some(HLOCAL(sd.0))) };
        Ok(ours)
    }

    pub fn create(path: &Path) -> std::io::Result<()> {
        let sd = Descriptor::ours()?;
        let attributes = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0.0,
            bInheritHandle: false.into(),
        };
        // SAFETY: `attributes` et `sd` vivent jusqu'à la fin de l'appel. La
        // création échoue si le chemin existe déjà : aucun lien n'est suivi.
        unsafe { CreateDirectoryW(&HSTRING::from(path.as_os_str()), Some(&attributes)) }.map_err(os)
    }

    pub fn is_trusted(path: &Path) -> std::io::Result<bool> {
        trusted(&open_dir(path, READ_CONTROL.0)?)
    }

    pub fn secure_if_trusted(path: &Path) -> std::io::Result<bool> {
        let handle = open_dir(path, READ_CONTROL.0 | WRITE_DAC.0)?;
        if !trusted(&handle)? {
            return Ok(false);
        }
        let sd = Descriptor::ours()?;
        let dacl = sd.dacl()?;
        // SAFETY: handle valide ; `dacl` pointe dans `sd`, vivant ici.
        let status = unsafe {
            SetSecurityInfo(
                handle.0,
                SE_FILE_OBJECT,
                DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
                None,
                None,
                Some(dacl),
                None,
            )
        };
        if status.is_err() {
            return Err(std::io::Error::from_raw_os_error(status.0 as i32));
        }
        Ok(true)
    }
}
