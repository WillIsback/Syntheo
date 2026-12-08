//! Imports locaux en cours vers le module « Sur ce poste » (issue 896).
//!
//! La fin d'une écoute arrête le module, et la fin d'un import local aussi.
//! Sans ce registre, l'arrêt lancé à la fin d'une écoute pouvait couper un
//! import qui venait de démarrer : file_stream reprenait à la position
//! atteinte, mais le module se relançait au milieu du fichier. Un import
//! s'inscrit avant de joindre le module ; l'inscription et l'arrêt passent
//! par le même verrou, donc un arrêt est soit fini avant l'import (qui
//! relance alors le module avant son premier envoi), soit annulé.

use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

#[derive(Default)]
pub struct OnDeviceImports {
    active: AtomicUsize,
    gate: tokio::sync::Mutex<()>,
}

/// Inscription d'un import local ; retirée quand elle est relâchée (fin de
/// l'import ou tâche annulée).
pub struct OnDeviceImport(Arc<OnDeviceImports>);

impl Drop for OnDeviceImport {
    fn drop(&mut self) {
        self.0.active.fetch_sub(1, Ordering::SeqCst);
    }
}

/// Arrêter le module ? Seulement sans écoute et sans import local en cours.
pub fn should_stop_module(listening: bool, active_imports: usize) -> bool {
    !listening && active_imports == 0
}

impl OnDeviceImports {
    pub async fn enter(self: &Arc<Self>) -> OnDeviceImport {
        let _gate = self.gate.lock().await;
        self.active.fetch_add(1, Ordering::SeqCst);
        OnDeviceImport(self.clone())
    }

    /// Lance `stop` si `should_stop_module` le permet, verrou tenu pendant
    /// l'arrêt. Rend vrai si le module a été arrêté.
    pub async fn stop_unless_in_use<F: Future<Output = ()>>(
        &self,
        listening: bool,
        stop: impl FnOnce() -> F,
    ) -> bool {
        let _gate = self.gate.lock().await;
        if !should_stop_module(listening, self.active.load(Ordering::SeqCst)) {
            return false;
        }
        stop().await;
        true
    }
}

/// Arrêt du module (fin d'écoute ou fin d'import), sauf écoute ou import
/// local en cours.
pub async fn stop_module_unless_in_use<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    listening: bool,
) {
    use tauri::Manager;
    match app.try_state::<Arc<OnDeviceImports>>() {
        Some(imports) => {
            imports
                .stop_unless_in_use(listening, || crate::on_device::stop(app))
                .await;
        }
        None if !listening => crate::on_device::stop(app).await,
        None => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_only_without_listening_and_without_local_import() {
        assert!(should_stop_module(false, 0));
        assert!(!should_stop_module(false, 1));
        assert!(!should_stop_module(true, 0));
        assert!(!should_stop_module(true, 2));
    }

    #[tokio::test]
    async fn end_of_listening_keeps_the_module_for_a_running_import() {
        let imports = Arc::new(OnDeviceImports::default());
        let import = imports.enter().await;
        assert!(!imports.stop_unless_in_use(false, || async {}).await);
        drop(import);
        assert!(imports.stop_unless_in_use(false, || async {}).await);
    }

    #[tokio::test]
    async fn the_last_of_two_imports_stops_the_module() {
        let imports = Arc::new(OnDeviceImports::default());
        let first = imports.enter().await;
        let second = imports.enter().await;
        drop(first);
        assert!(!imports.stop_unless_in_use(false, || async {}).await);
        drop(second);
        assert!(imports.stop_unless_in_use(false, || async {}).await);
    }

    #[tokio::test]
    async fn an_import_waits_for_a_stop_in_progress() {
        let imports = Arc::new(OnDeviceImports::default());
        let (release, wait) = tokio::sync::oneshot::channel::<()>();
        let stopping = {
            let imports = imports.clone();
            tokio::spawn(async move {
                imports
                    .stop_unless_in_use(false, || async {
                        let _ = wait.await;
                    })
                    .await
            })
        };
        tokio::task::yield_now().await;
        let entering = {
            let imports = imports.clone();
            tokio::spawn(async move { imports.enter().await })
        };
        tokio::task::yield_now().await;
        assert!(!entering.is_finished());
        release.send(()).unwrap();
        assert!(stopping.await.unwrap());
        let _import = entering.await.unwrap();
        assert!(!imports.stop_unless_in_use(false, || async {}).await);
    }
}
