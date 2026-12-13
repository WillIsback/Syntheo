use syntheo_db_core::Db;
use syntheo_db_execute::{DbExecutor, ProxyQueryMethod, ProxyQueryResult};
use syntheo_db_reactive::{LiveQueryRuntime, QueryEventSink, SubscriptionRegistration};
use tauri::ipc::Channel;

use crate::{QueryEvent, Result, TransactionStatement};

mod open;
mod renderer;
#[cfg(test)]
mod startup_tests;

pub use open::{open_app_db, open_app_db_unmigrated};

#[derive(Clone)]
pub struct QueryEventChannel {
    channel: Channel<QueryEvent>,
    session: std::sync::Arc<renderer::RendererSession>,
}

impl QueryEventChannel {
    #[cfg(test)]
    pub fn new(channel: Channel<QueryEvent>) -> Self {
        Self {
            channel,
            session: Default::default(),
        }
    }
}

impl QueryEventSink for QueryEventChannel {
    fn send_result(&self, rows: Vec<serde_json::Value>) -> std::result::Result<(), String> {
        self.session.send(&self.channel, QueryEvent::Result(rows))
    }

    fn send_error(&self, error: String) -> std::result::Result<(), String> {
        self.session.send(&self.channel, QueryEvent::Error(error))
    }
}

pub struct PluginDbRuntime {
    db: std::sync::Arc<Db>,
    schema_ready: tokio::sync::OnceCell<()>,
    startup_tx: tokio::sync::watch::Sender<Option<std::result::Result<(), String>>>,
    startup_status: std::sync::RwLock<crate::StartupStatus>,
    synced_write_barrier: tokio::sync::RwLock<()>,
    executor: DbExecutor,
    live_query_runtime: LiveQueryRuntime<QueryEventChannel>,
    renderer_subscriptions: renderer::RendererSubscriptions,
}

impl PluginDbRuntime {
    pub fn new(db: std::sync::Arc<Db>) -> Self {
        let (startup_tx, _) = tokio::sync::watch::channel(None);
        Self {
            db: std::sync::Arc::clone(&db),
            schema_ready: tokio::sync::OnceCell::new(),
            startup_tx,
            startup_status: std::sync::RwLock::new(crate::StartupStatus::for_phase(
                crate::StartupPhase::PreparingDatabase,
            )),
            synced_write_barrier: tokio::sync::RwLock::new(()),
            executor: DbExecutor::new(std::sync::Arc::clone(&db)),
            live_query_runtime: LiveQueryRuntime::new(db),
            renderer_subscriptions: Default::default(),
        }
    }

    pub fn pool(&self) -> &sqlx::SqlitePool {
        self.db.pool()
    }

    pub async fn synced_write_guard(&self) -> tokio::sync::RwLockReadGuard<'_, ()> {
        self.synced_write_barrier.read().await
    }

    pub(crate) async fn ensure_app_schema(&self) -> Result<()> {
        self.schema_ready
            .get_or_try_init(|| async {
                syntheo_db_app::prepare_schema_with_progress(self.db.as_ref(), |progress| {
                    if progress.completed < progress.total {
                        self.set_startup_status_if_running(crate::StartupStatus {
                            phase: crate::StartupPhase::MigratingDatabase,
                            migration_current: Some(
                                u32::try_from(progress.completed + 1).unwrap_or(u32::MAX),
                            ),
                            migration_total: Some(
                                u32::try_from(progress.total).unwrap_or(u32::MAX),
                            ),
                        });
                    } else {
                        self.set_startup_status_if_running(crate::StartupStatus::for_phase(
                            crate::StartupPhase::PreparingDatabase,
                        ));
                    }
                })
                .await
            })
            .await?;
        Ok(())
    }

    /// Applique les migrations, puis publie le résultat attendu par
    /// `wait_until_ready`. Le pool est exposé avant : toute tâche de démarrage
    /// qui touche au schéma doit attendre `wait_until_ready`. Un verrou
    /// passager est repris (issue 968) : un second essai réussissait, mais
    /// l'échec était déjà publié et l'écran « could not start » affiché.
    pub async fn run_startup(&self) {
        let mut retries = 0;
        let result = loop {
            match self.ensure_app_schema().await {
                Ok(()) => break Ok(()),
                Err(error) => {
                    let error = error.to_string();
                    if retries >= STARTUP_LOCK_RETRIES || !is_database_busy(&error) {
                        break Err(error);
                    }
                    retries += 1;
                    tracing::warn!(%error, retries, "database startup retried after a lock");
                    tokio::time::sleep(STARTUP_LOCK_RETRY_DELAY).await;
                }
            }
        };
        self.finish_startup(result);
    }

    pub(crate) fn set_startup_status_if_running(&self, status: crate::StartupStatus) {
        let mut current = self.startup_status.write().unwrap();
        if matches!(
            current.phase,
            crate::StartupPhase::Ready | crate::StartupPhase::Failed
        ) {
            return;
        }
        *current = status;
    }

    fn set_startup_status(&self, status: crate::StartupStatus) {
        *self.startup_status.write().unwrap() = status;
    }

    pub fn startup_status(&self) -> crate::StartupStatus {
        self.startup_status.read().unwrap().clone()
    }

    fn finish_startup(&self, result: std::result::Result<(), String>) {
        let phase = if result.is_ok() {
            crate::StartupPhase::Ready
        } else {
            crate::StartupPhase::Failed
        };
        self.set_startup_status(crate::StartupStatus::for_phase(phase));
        self.startup_tx.send_replace(Some(result));
    }

    pub async fn wait_until_ready(&self) -> Result<()> {
        let mut rx = self.startup_tx.subscribe();
        let outcome = rx
            .wait_for(|value| value.is_some())
            .await
            .map_err(|_| std::io::Error::other("database startup was interrupted"))?
            .clone();
        match outcome {
            Some(Ok(())) => Ok(()),
            Some(Err(message)) => Err(std::io::Error::other(message).into()),
            None => unreachable!("waited until startup reported a result"),
        }
    }

    pub async fn execute(
        &self,
        sql: String,
        params: Vec<serde_json::Value>,
    ) -> Result<Vec<serde_json::Value>> {
        let _write_guard = self.synced_write_barrier.read().await;
        self.ensure_app_schema().await?;
        Ok(self.executor.execute(sql, params).await?)
    }

    pub async fn execute_transaction(
        &self,
        statements: Vec<TransactionStatement>,
    ) -> Result<Vec<u64>> {
        let _write_guard = self.synced_write_barrier.read().await;
        self.ensure_app_schema().await?;
        let statements = statements.into_iter().map(Into::into).collect();
        Ok(self.executor.execute_transaction(statements).await?)
    }

    pub async fn execute_proxy(
        &self,
        sql: String,
        params: Vec<serde_json::Value>,
        method: ProxyQueryMethod,
    ) -> Result<ProxyQueryResult> {
        let _write_guard = self.synced_write_barrier.read().await;
        self.ensure_app_schema().await?;
        Ok(self.executor.execute_proxy(sql, params, method).await?)
    }

    pub async fn subscribe(
        &self,
        sql: String,
        params: Vec<serde_json::Value>,
        sink: QueryEventChannel,
    ) -> Result<SubscriptionRegistration> {
        self.ensure_app_schema().await?;
        let session = sink.session.clone();
        let registration = self.live_query_runtime.subscribe(sql, params, sink).await?;
        if !session.register(&registration.id) {
            let _ = self.live_query_runtime.unsubscribe(&registration.id).await;
            return Err(std::io::Error::other("live query renderer has closed").into());
        }
        Ok(registration)
    }

    pub async fn unsubscribe(&self, subscription_id: &str) -> syntheo_db_reactive::Result<()> {
        let result = self.live_query_runtime.unsubscribe(subscription_id).await;
        self.renderer_subscriptions.remove(subscription_id);
        result
    }

    pub(crate) fn query_channel(
        &self,
        label: &str,
        channel: Channel<QueryEvent>,
    ) -> QueryEventChannel {
        QueryEventChannel {
            channel,
            session: self.renderer_subscriptions.session(label),
        }
    }

    pub(crate) fn close_webview_subscriptions(&self, label: &str) -> Vec<String> {
        self.renderer_subscriptions.close(label)
    }
}

/// Verrou de SQLite (SQLITE_BUSY et ses variantes, même message), y compris
/// celui que le `busy_timeout` ne couvre pas : montée en écriture d'une
/// transaction différée, reprise du journal WAL.
fn is_database_busy(error: &str) -> bool {
    error.contains("database is locked")
}

/// Reprises des migrations sur un verrou passager (issue 968), au-delà du
/// `busy_timeout` de 5 s de chaque connexion : 3 reprises, une seconde
/// d'écart, soit au plus une vingtaine de secondes avant l'échec.
const STARTUP_LOCK_RETRIES: u32 = 3;
const STARTUP_LOCK_RETRY_DELAY: std::time::Duration = std::time::Duration::from_secs(1);
