use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use tauri_plugin_fs_sync::FsSyncPluginExt;

use crate::destination::{self, ChosenExportPaths, Destination};
use crate::print;

pub struct Export<'a, R: tauri::Runtime, M: tauri::Manager<R>> {
    manager: &'a M,
    _runtime: std::marker::PhantomData<fn() -> R>,
}

impl<'a, R: tauri::Runtime, M: tauri::Manager<R>> Export<'a, R, M> {
    // Dossiers où l'export peut créer un fichier (issue 422) : ceux des
    // paramètres, et Téléchargements, utilisé quand aucun n'est choisi.
    pub async fn export_folders(&self) -> Vec<PathBuf> {
        let mut folders = Vec::new();
        if let Some(db) = self.manager.try_state::<tauri_plugin_db::ManagedState>() {
            match destination::configured_export_folders(db.pool()).await {
                Ok(configured) => folders.extend(configured),
                Err(error) => eprintln!("[export] failed to read the export folder: {error}"),
            }
        }
        if let Ok(downloads) = self.manager.path().download_dir() {
            folders.push(downloads);
        }
        folders
    }

    // Chemin rendu par la boîte de dialogue « Enregistrer sous ».
    pub fn remember_chosen_path(&self, path: PathBuf) {
        if let Some(chosen) = self.manager.try_state::<ChosenExportPaths>() {
            chosen.remember(path);
        }
    }

    async fn authorize(&self, path: &Path, extensions: &[&str]) -> Result<Destination, String> {
        let folders = self.export_folders().await;
        let chosen = self
            .manager
            .try_state::<ChosenExportPaths>()
            .ok_or_else(|| "export plugin is not initialized".to_string())?;
        destination::authorize(path, extensions, &folders, &chosen)
    }

    // Images jointes du mémo et de la synthèse (issue 807), lues dans le
    // dossier `attachments/` de la session. Pièce absente, illisible ou plus
    // grosse que le budget restant (jamais chargée en mémoire) : son texte
    // alternatif. Sans session : aucune image.
    fn read_images(
        &self,
        input: &crate::ExportInput,
        session_id: Option<&str>,
    ) -> syntheo_export_core::ExportImages {
        let Some(session_id) = session_id.filter(|id| !id.is_empty()) else {
            return syntheo_export_core::ExportImages::new();
        };
        syntheo_export_core::collect_export_images(input, |attachment_id, max_bytes| {
            match self.manager.fs_sync().attachment_read_at_most(
                session_id,
                attachment_id,
                u64::try_from(max_bytes).unwrap_or(u64::MAX),
            ) {
                Ok(Some(bytes)) => Some(bytes),
                Ok(None) => {
                    eprintln!("[export] attachment image over the budget left as alt text");
                    None
                }
                Err(error) => {
                    eprintln!("[export] attachment image unreadable: {error}");
                    None
                }
            }
        })
    }

    pub async fn export_pdf(
        &self,
        path: &Path,
        input: impl Into<crate::ExportInput>,
        session_id: Option<&str>,
    ) -> Result<(), String> {
        let input = input.into();
        let images = self.read_images(&input, session_id);
        let pdf = syntheo_export_core::render_pdf_with_images(input, &images)
            .map_err(|e| e.to_string())?;
        let destination = self.authorize(path, destination::PDF_EXTENSIONS).await?;
        destination::write_export(path, destination, &pdf).map_err(|e| e.to_string())
    }

    pub async fn export_text(&self, path: &Path, content: &str) -> Result<(), String> {
        let destination = self.authorize(path, destination::TEXT_EXTENSIONS).await?;
        destination::write_export(path, destination, content.as_bytes()).map_err(|e| e.to_string())
    }

    // Dossier privé des PDF à imprimer, dans le cache de l'app.
    pub fn print_dir(&self) -> Result<PathBuf, crate::Error> {
        let cache = self
            .manager
            .path()
            .app_cache_dir()
            .map_err(|e| std::io::Error::other(e.to_string()))?;
        Ok(cache.join(print::PRINT_DIR_NAME))
    }

    // Écrit le PDF à imprimer sous un nom non devinable et renvoie son chemin.
    pub fn export_print_pdf(
        &self,
        input: impl Into<crate::ExportInput>,
        session_id: Option<&str>,
    ) -> Result<PathBuf, crate::Error> {
        let input = input.into();
        let images = self.read_images(&input, session_id);
        let dir = self.print_dir()?;
        print::prepare_print_dir(&dir)?;
        print::cleanup_print_dir(&dir, print::PRINT_FILE_TTL, SystemTime::now());

        let title = input
            .metadata
            .as_ref()
            .map(|metadata| metadata.title.as_str())
            .unwrap_or_default();
        let path = print::new_print_path(&dir, title);
        syntheo_export_core::export_pdf_with_images(&path, input, &images)?;
        Ok(path)
    }

    // Supprime les PDF à imprimer plus vieux que `min_age`.
    pub fn cleanup_print_files(&self, min_age: Duration) -> Result<usize, crate::Error> {
        let dir = self.print_dir()?;
        Ok(print::cleanup_print_dir(&dir, min_age, SystemTime::now()))
    }
}

pub trait ExportPluginExt<R: tauri::Runtime> {
    fn export(&self) -> Export<'_, R, Self>
    where
        Self: tauri::Manager<R> + Sized;
}

impl<R: tauri::Runtime, T: tauri::Manager<R>> ExportPluginExt<R> for T {
    fn export(&self) -> Export<'_, R, Self>
    where
        Self: Sized,
    {
        Export {
            manager: self,
            _runtime: std::marker::PhantomData,
        }
    }
}
