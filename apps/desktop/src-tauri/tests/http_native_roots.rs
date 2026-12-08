#![cfg(target_os = "linux")]
//! Issue 891 : la synthèse et le chat passent par le client HTTP de
//! tauri-plugin-http. Une autorité de certification absente des racines
//! publiques mais installée sur le poste (proxy d'entreprise qui inspecte le
//! TLS) doit être acceptée. Certificats générés à l'exécution : aucune clé
//! dans le dépôt. Un seul test dans ce binaire : il modifie `SSL_CERT_FILE`.

use std::io::Write;
use std::sync::Arc;

use rcgen::{BasicConstraints, CertificateParams, IsCa, KeyPair};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_rustls::rustls;

/// Une AC absente des racines publiques mais présente dans le magasin du
/// système est acceptée par le client HTTP de la synthèse et du chat.
#[tokio::test(flavor = "multi_thread")]
async fn plugin_http_client_trusts_a_ca_from_the_system_store() {
    // 1. AC auto-signée, puis certificat « localhost » signé par cette AC.
    let ca_key = KeyPair::generate().expect("clé de l'AC");
    let mut ca_params = CertificateParams::new(Vec::new()).expect("paramètres de l'AC");
    ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    let ca = ca_params.self_signed(&ca_key).expect("AC");
    let leaf_key = KeyPair::generate().expect("clé du serveur");
    let leaf = CertificateParams::new(vec!["localhost".to_owned()])
        .expect("paramètres du serveur")
        .signed_by(&leaf_key, &ca, &ca_key)
        .expect("certificat du serveur");

    // 2. Magasin du système : rustls-native-certs lit SSL_CERT_FILE à la
    //    place du magasin de la plateforme quand la variable est définie.
    let mut store = tempfile::NamedTempFile::new().expect("fichier de l'AC");
    store.write_all(ca.pem().as_bytes()).expect("AC écrite");
    // SAFETY : seul test de ce binaire, la variable est posée avant tout
    // autre fil qui la lirait.
    unsafe { std::env::set_var("SSL_CERT_FILE", store.path()) };

    // 3. Serveur TLS local qui répond « ok ».
    // Serveur de test seulement : ring est le fournisseur déjà présent dans
    // l'arbre (pas d'aws-lc-rs) ; l'absence d'échange post-quantique n'a pas
    // d'importance ici.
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
    // Deux connexions : le client du plugin, puis le diagnostic de
    // certificat (issue 900).
    let server = tokio::spawn(async move {
        for _ in 0..2 {
            let (stream, _) = listener.accept().await.expect("connexion");
            let mut tls = acceptor.accept(stream).await.expect("poignée de main TLS");
            let mut buffer = [0u8; 1024];
            let _ = tls.read(&mut buffer).await;
            tls.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok")
                .await
                .expect("réponse");
            let _ = tls.shutdown().await;
        }
    });

    // 4. Client de tauri-plugin-http, celui de la synthèse et du chat.
    let response = tauri_plugin_http::reqwest::Client::new()
        .get(format!("https://localhost:{port}/"))
        .send()
        .await
        .expect("le client accepte l'AC du poste");
    assert_eq!(response.status(), 200);
    assert_eq!(response.text().await.unwrap(), "ok");

    // 5. Issue 900 : avec les mêmes racines, le diagnostic de certificat ne
    //    conclut pas à un refus.
    assert!(
        !syntheo_desktop_lib::server_certificate_rejected(format!("https://localhost:{port}/v1"))
            .await
            .expect("diagnostic")
    );
    server.await.expect("serveur");
}
