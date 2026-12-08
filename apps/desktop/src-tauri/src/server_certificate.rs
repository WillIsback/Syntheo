//! Issue 900 : la sonde « Tester la connexion » passe par tauri-plugin-http,
//! qui ne transmet à l'interface que le texte de surface de l'erreur reqwest
//! (« error sending request for url (…) »). Un certificat refusé, une
//! connexion refusée et un nom introuvable y donnent le même texte : la cause
//! rustls reste dans la chaîne `source()`, jamais sérialisée.
//!
//! Après un échec réseau de la sonde, l'interface demande ici si le serveur a
//! été refusé pour son certificat. La requête passe par le client du plugin
//! lui-même, donc par les mêmes racines de confiance (magasin du poste et
//! racines publiques, issue 891), sans clé ni corps.

use std::error::Error as StdError;
use std::time::Duration;

use tauri_plugin_http::reqwest;

const TIMEOUT: Duration = Duration::from_secs(5);

/// Vrai si une requête vers cette adresse `https://` échoue parce que le poste
/// ne reconnaît pas (ou refuse) le certificat du serveur. Faux dans tous les
/// autres cas, y compris une adresse non chiffrée ou invalide. Erreur
/// seulement si le client HTTP ne peut pas être construit.
///
/// Le type `Result` garde la commande visible du test du relay
/// (`every_bound_command_is_allowed_or_excluded`), qui ne lit pas les
/// liaisons à type de retour explicite.
#[tauri::command]
#[specta::specta]
pub async fn server_certificate_rejected(url: String) -> Result<bool, String> {
    let Some(url) = https_url(&url) else {
        return Ok(false);
    };
    // Client par défaut du plugin : mêmes racines, même connecteur rustls.
    // Aucune redirection, aucun en-tête d'authentification, aucun corps.
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(TIMEOUT)
        .build()
        .map_err(|error| error.to_string())?;
    let rejected = match client.head(url.clone()).send().await {
        Ok(_) => false,
        Err(error) => is_certificate_error(&error),
    };
    // L'hôte seul : un chemin ou un paramètre pourrait porter un jeton.
    tracing::info!(
        host = url.host_str().unwrap_or_default(),
        rejected,
        "server_certificate_check"
    );
    Ok(rejected)
}

/// Même garde que la sonde (`validateProviderBaseUrl`, `validate_base_url`),
/// limitée au `https://` : sans chiffrement, pas de certificat à juger.
fn https_url(raw: &str) -> Option<reqwest::Url> {
    let url = owhisper_client::validate_provider_base_url(raw).ok()?;
    (url.scheme() == "https").then_some(url)
}

/// La chaîne d'erreurs contient-elle un refus de certificat par rustls
/// (`invalid peer certificate: UnknownIssuer`, `…: Expired`, `…:
/// NotValidForName`…) ? `io::Error::source()` saute l'erreur qu'il enveloppe :
/// c'est son texte, qui est celui de l'erreur enveloppée, qui est comparé.
pub(crate) fn is_certificate_error(error: &(dyn StdError + 'static)) -> bool {
    let mut current = Some(error);
    while let Some(error) = current {
        if error.to_string().contains("invalid peer certificate") {
            return true;
        }
        current = error.source();
    }
    false
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use std::sync::Arc;

    use rcgen::{BasicConstraints, CertificateParams, IsCa, KeyPair};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio_rustls::rustls;

    use super::*;

    /// Défaut du certificat présenté par le serveur de test.
    enum Flaw {
        /// Signé par une AC générée à l'exécution, absente du poste.
        UnknownAuthority,
        /// Auto-signé.
        SelfSigned,
        /// Émis pour un autre nom que `localhost`.
        OtherName,
        /// Expiré.
        Expired,
    }

    /// Serveur TLS local au certificat défectueux. Aucune clé dans le dépôt.
    async fn flawed_server(flaw: Flaw) -> u16 {
        let leaf_key = KeyPair::generate().expect("clé du serveur");
        let name = match flaw {
            Flaw::OtherName => "serveur.exemple.test",
            _ => "localhost",
        };
        let mut params = CertificateParams::new(vec![name.to_owned()]).expect("paramètres");
        if let Flaw::Expired = flaw {
            params.not_before = rcgen::date_time_ymd(2020, 1, 1);
            params.not_after = rcgen::date_time_ymd(2021, 1, 1);
        }
        let leaf = match flaw {
            Flaw::SelfSigned => params.self_signed(&leaf_key).expect("certificat"),
            _ => {
                let ca_key = KeyPair::generate().expect("clé de l'AC");
                let mut ca_params = CertificateParams::new(Vec::new()).expect("AC");
                ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
                let ca = ca_params.self_signed(&ca_key).expect("AC");
                params
                    .signed_by(&leaf_key, &ca, &ca_key)
                    .expect("certificat")
            }
        };
        // Serveur de test seulement : ring est le fournisseur déjà présent
        // dans l'arbre.
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let config = rustls::ServerConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .expect("versions TLS")
            .with_no_client_auth()
            .with_single_cert(
                vec![leaf.der().clone()],
                rustls::pki_types::PrivateKeyDer::Pkcs8(leaf_key.serialize_der().into()),
            )
            .expect("configuration du serveur");
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("écoute locale");
        let port = listener.local_addr().expect("port").port();
        tokio::spawn(async move {
            while let Ok((stream, _)) = listener.accept().await {
                let acceptor = acceptor.clone();
                tokio::spawn(async move {
                    // Le client refuse le certificat : la poignée de main
                    // échoue ici, c'est attendu.
                    if let Ok(mut tls) = acceptor.accept(stream).await {
                        let mut buffer = [0u8; 1024];
                        let _ = tls.read(&mut buffer).await;
                        let _ = tls
                            .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 0\r\n\r\n")
                            .await;
                    }
                });
            }
        });
        port
    }

    async fn plugin_error(url: &str) -> reqwest::Error {
        reqwest::Client::new()
            .get(url)
            .send()
            .await
            .expect_err("la requête échoue")
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn the_plugin_error_text_does_not_name_the_certificate() {
        let port = flawed_server(Flaw::UnknownAuthority).await;
        let error = plugin_error(&format!("https://localhost:{port}/v1/models")).await;
        // Ce que l'interface reçoit : le texte de l'erreur du plugin.
        let shown = tauri_plugin_http::Error::Network(error).to_string();
        assert!(
            shown.starts_with("error sending request for url"),
            "{shown}"
        );
        assert!(!shown.contains("certificate"), "{shown}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn every_certificate_flaw_is_a_certificate_error() {
        for flaw in [
            Flaw::UnknownAuthority,
            Flaw::SelfSigned,
            Flaw::OtherName,
            Flaw::Expired,
        ] {
            let port = flawed_server(flaw).await;
            let url = format!("https://localhost:{port}/v1");
            let error = plugin_error(&format!("{url}/models")).await;
            assert!(is_certificate_error(&error), "{error:?}");
            assert!(server_certificate_rejected(url).await.unwrap());
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_refused_connection_or_unknown_name_is_not_a_certificate_error() {
        // Un port local où rien n'écoute : la connexion est refusée.
        let port = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("écoute locale")
            .local_addr()
            .expect("port")
            .port();
        let refused = format!("https://127.0.0.1:{port}/v1");
        let error = plugin_error(&refused).await;
        assert!(!is_certificate_error(&error), "{error:?}");
        assert!(!server_certificate_rejected(refused).await.unwrap());

        // Nom réservé, jamais résolu (RFC 2606).
        let unknown = "https://serveur.invalid/v1";
        let error = plugin_error(unknown).await;
        assert!(!is_certificate_error(&error), "{error:?}");
        assert!(!server_certificate_rejected(unknown.into()).await.unwrap());
    }

    #[tokio::test]
    async fn only_plain_https_addresses_are_checked() {
        for url in [
            "http://localhost:1/v1",
            "http://api.example.com/v1",
            "pas une adresse",
            "https://moi:secret@localhost:1/",
            "ftp://localhost/",
        ] {
            assert!(
                !server_certificate_rejected(url.into()).await.unwrap(),
                "{url}"
            );
        }
    }
}
