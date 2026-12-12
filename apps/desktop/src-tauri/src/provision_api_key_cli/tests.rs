use super::*;

use std::cell::RefCell;
use std::collections::HashMap;

const KEY: &str = "cle-factice-0001";

fn args(list: &[&str]) -> impl Iterator<Item = OsString> {
    list.iter()
        .map(OsString::from)
        .collect::<Vec<_>>()
        .into_iter()
}

/// Trousseau factice : compte -> valeur, jamais le trousseau du poste.
#[derive(Default)]
struct FakeKeychain {
    entries: RefCell<HashMap<String, String>>,
    writes: RefCell<u32>,
}

impl FakeKeychain {
    fn store(&self) -> impl FnOnce(&str, &str) -> Result<(), String> + '_ {
        |key, value| {
            *self.writes.borrow_mut() += 1;
            self.entries
                .borrow_mut()
                .insert(format!("{SECRET_SCOPE}:{key}"), value.to_owned());
            Ok(())
        }
    }

    fn get(&self, account: &str) -> Option<String> {
        self.entries.borrow().get(account).cloned()
    }
}

fn one(id: &str) -> ImposedServer {
    ImposedServer::One(id.to_owned())
}

/// Sortie et erreur telles que le script de la DSI les recevrait.
fn printed(result: Result<String, String>) -> (i32, String) {
    let mut out = Vec::new();
    let mut err = Vec::new();
    let code = report(result, &mut out, &mut err);
    let text = String::from_utf8(out).unwrap() + &String::from_utf8(err).unwrap();
    (code, text)
}

#[test]
fn ordinary_launches_are_left_alone() {
    assert_eq!(parse(args(&[])), None);
    assert_eq!(parse(args(&["syntheo://open"])), None);
    assert_eq!(parse(args(&["--install-machine-policy"])), None);
    assert_eq!(parse(args(&["--provision-api-keyx", "synthesis"])), None);
}

#[test]
fn takes_exactly_one_category_and_never_the_key() {
    assert_eq!(
        parse(args(&["--provision-api-key", "synthesis"])),
        Some(Ok(Category::Synthesis))
    );
    assert_eq!(
        parse(args(&["--provision-api-key", "transcription"])),
        Some(Ok(Category::Transcription))
    );
    assert!(matches!(
        parse(args(&["--provision-api-key"])),
        Some(Err(_))
    ));
    assert!(matches!(
        parse(args(&["--provision-api-key", "autre"])),
        Some(Err(_))
    ));
    // Une clé passée en argument serait visible dans la liste des processus.
    let refused = parse(args(&["--provision-api-key", "synthesis", KEY]));
    assert!(matches!(&refused, Some(Err(message)) if !message.contains(KEY)));
}

#[test]
fn stores_the_key_read_on_standard_input_like_the_settings_screen() {
    let keychain = FakeKeychain::default();
    let result = provision(
        Category::Synthesis,
        one("custom"),
        KEY.as_bytes(),
        keychain.store(),
    );
    assert!(result.is_ok(), "{result:?}");
    // Même coordonnée que providers-storage.ts : portée, puis `<type>:<id>`.
    assert_eq!(
        keychain.get("ai-provider-api-keys:llm:custom").as_deref(),
        Some(KEY)
    );

    let keychain = FakeKeychain::default();
    provision(
        Category::Transcription,
        one("nvidia"),
        KEY.as_bytes(),
        keychain.store(),
    )
    .unwrap();
    assert_eq!(
        keychain.get("ai-provider-api-keys:stt:nvidia").as_deref(),
        Some(KEY)
    );
}

#[test]
fn refuses_without_an_imposed_server_for_that_category() {
    for category in [Category::Synthesis, Category::Transcription] {
        for imposed in [ImposedServer::None, ImposedServer::Ambiguous] {
            let keychain = FakeKeychain::default();
            let result = provision(category, imposed, KEY.as_bytes(), keychain.store());
            assert!(result.is_err(), "{category:?}");
            assert_eq!(*keychain.writes.borrow(), 0);
        }
    }
}

#[test]
fn running_again_replaces_the_key() {
    let keychain = FakeKeychain::default();
    provision(
        Category::Synthesis,
        one("custom"),
        KEY.as_bytes(),
        keychain.store(),
    )
    .unwrap();
    provision(
        Category::Synthesis,
        one("custom"),
        "cle-factice-0002".as_bytes(),
        keychain.store(),
    )
    .unwrap();
    assert_eq!(
        keychain.get("ai-provider-api-keys:llm:custom").as_deref(),
        Some("cle-factice-0002")
    );
    assert_eq!(keychain.entries.borrow().len(), 1);
}

#[test]
fn trims_spaces_line_endings_and_a_byte_order_mark() {
    for input in [
        "cle-factice-0001\n",
        "cle-factice-0001\r\n",
        "  cle-factice-0001 \t\r\n",
        "\u{feff}cle-factice-0001\r\n",
    ] {
        let keychain = FakeKeychain::default();
        provision(
            Category::Synthesis,
            one("custom"),
            input.as_bytes(),
            keychain.store(),
        )
        .unwrap();
        assert_eq!(
            keychain.get("ai-provider-api-keys:llm:custom").as_deref(),
            Some(KEY),
            "{input:?}"
        );
    }
}

#[test]
fn refuses_an_empty_or_malformed_key() {
    for input in [
        &b""[..],
        b" \r\n",
        b"\xef\xbb\xbf\r\n",
        b"cle-factice-0001\ncle-factice-0002\n",
        b"cle\xff",
    ] {
        let keychain = FakeKeychain::default();
        let result = provision(Category::Synthesis, one("custom"), input, keychain.store());
        assert!(result.is_err(), "{input:?}");
        assert_eq!(*keychain.writes.borrow(), 0);
    }
    let long = "a".repeat(MAX_KEY_BYTES + 1);
    let keychain = FakeKeychain::default();
    let result = provision(
        Category::Synthesis,
        one("custom"),
        long.as_bytes(),
        keychain.store(),
    );
    assert!(result.is_err());
    assert_eq!(*keychain.writes.borrow(), 0);
}

#[test]
fn never_prints_the_key() {
    // Réussite.
    let keychain = FakeKeychain::default();
    let (code, text) = printed(provision(
        Category::Synthesis,
        one("custom"),
        KEY.as_bytes(),
        keychain.store(),
    ));
    assert_eq!(code, 0);
    assert!(!text.is_empty() && !text.contains(KEY), "{text}");

    // Refus par la politique.
    let (code, text) = printed(provision(
        Category::Transcription,
        ImposedServer::None,
        KEY.as_bytes(),
        FakeKeychain::default().store(),
    ));
    assert_ne!(code, 0);
    assert!(!text.contains(KEY), "{text}");

    // Clé sur plusieurs lignes.
    let (code, text) = printed(provision(
        Category::Synthesis,
        one("custom"),
        format!("{KEY}\n{KEY}").as_bytes(),
        FakeKeychain::default().store(),
    ));
    assert_ne!(code, 0);
    assert!(!text.contains(KEY), "{text}");

    // Le trousseau échoue en citant la valeur : elle est masquée.
    let (code, text) = printed(provision(
        Category::Synthesis,
        one("custom"),
        KEY.as_bytes(),
        |_: &str, value: &str| Err(format!("keychain refused {value}")),
    ));
    assert_ne!(code, 0);
    assert!(!text.contains(KEY), "{text}");
}
