use assert_fs::TempDir;
use assert_fs::fixture::PathChild;
use assert_fs::prelude::*;

use crate::FsSyncCore;
use crate::test_fixtures::UUID_1;

// Lecture bornée de l'export PDF (issue 807) : une pièce plus grosse que le
// budget restant n'est pas chargée en mémoire.
#[test]
fn attachment_read_at_most_skips_a_file_over_the_limit() {
    let temp = TempDir::new().unwrap();
    temp.child("sessions")
        .child(UUID_1)
        .create_dir_all()
        .unwrap();

    let core = FsSyncCore::new(temp.path().to_path_buf());
    core.attachment_save(UUID_1, b"hello", "image.png").unwrap();

    assert_eq!(
        core.attachment_read_at_most(UUID_1, "image.png", 5)
            .unwrap(),
        Some(b"hello".to_vec())
    );
    assert_eq!(
        core.attachment_read_at_most(UUID_1, "image.png", 4)
            .unwrap(),
        None
    );
    assert_eq!(
        core.attachment_read_at_most(UUID_1, "image.png", 0)
            .unwrap(),
        None
    );
    assert!(
        core.attachment_read_at_most(UUID_1, "absente.png", 5)
            .is_err()
    );
}

#[cfg(unix)]
#[test]
fn attachment_read_at_most_refuses_a_symlink_leaving_the_attachments_dir() {
    let temp = TempDir::new().unwrap();
    let attachments = temp.child("sessions").child(UUID_1).child("attachments");
    attachments.create_dir_all().unwrap();
    temp.child("secret.png").write_str("secret").unwrap();
    std::os::unix::fs::symlink(
        temp.child("secret.png").path(),
        attachments.child("link.png").path(),
    )
    .unwrap();

    let core = FsSyncCore::new(temp.path().to_path_buf());

    assert!(
        core.attachment_read_at_most(UUID_1, "link.png", 100)
            .is_err()
    );
}

// Un tube nommé déposé dans `attachments/` ne doit pas bloquer l'export :
// seul un fichier ordinaire est lu. La lecture tourne dans un fil à part pour
// que le test échoue au lieu de se figer si l'ouverture bloque.
#[cfg(unix)]
#[test]
fn attachment_read_at_most_refuses_a_named_pipe() {
    let temp = TempDir::new().unwrap();
    let attachments = temp.child("sessions").child(UUID_1).child("attachments");
    attachments.create_dir_all().unwrap();
    let fifo = std::ffi::CString::new(
        attachments
            .child("tube.png")
            .path()
            .as_os_str()
            .as_encoded_bytes(),
    )
    .unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);

    let core = FsSyncCore::new(temp.path().to_path_buf());
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = sender.send(core.attachment_read_at_most(UUID_1, "tube.png", 100));
    });
    let result = receiver
        .recv_timeout(std::time::Duration::from_secs(5))
        .expect("reading a named pipe must not block");
    assert!(result.is_err(), "{result:?}");
}

// Un dossier au nom d'une pièce n'est pas un fichier ordinaire non plus.
#[test]
fn attachment_read_at_most_refuses_a_directory() {
    let temp = TempDir::new().unwrap();
    let attachments = temp.child("sessions").child(UUID_1).child("attachments");
    attachments.child("dossier.png").create_dir_all().unwrap();

    let core = FsSyncCore::new(temp.path().to_path_buf());

    assert!(
        core.attachment_read_at_most(UUID_1, "dossier.png", 100)
            .is_err()
    );
}
