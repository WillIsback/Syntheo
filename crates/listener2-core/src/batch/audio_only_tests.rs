//! Issue 924 : le serveur de transcription ne reçoit que du son. Une vidéo
//! importée (chemin, fichier déposé, import d'un agent) part réencodée en MP3,
//! sans sa piste vidéo ; un fichier audio pur part tel quel.

use std::sync::Arc;

use wiremock::matchers::{method, path};
use wiremock::{Mock, MockServer, Request, ResponseTemplate};

use super::*;

/// Conteneur mp4 dont la piste 0 est une vidéo h264 et la piste 1 un sinus
/// AAC mono d'une seconde, partagé avec les tests du décodeur.
const VIDEO_THEN_AUDIO_MP4: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../audio-utils/tests/data/video-then-audio.mp4"
);

struct SilentRuntime;

impl BatchRuntime for SilentRuntime {
    fn emit(&self, _event: crate::BatchEvent) {}
}

async fn fake_server() -> MockServer {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/v1/audio/transcriptions"))
        .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
            "text": "bonjour",
            "words": [{ "word": "bonjour", "start": 0.0, "end": 0.5 }]
        })))
        .mount(&server)
        .await;
    server
}

fn params(server: &MockServer, model: &str) -> BatchParams {
    BatchParams {
        session_id: "33333333-3333-4333-8333-333333333333".to_string(),
        provider: BatchProvider::OpenAI,
        file_path: String::new(),
        audio: None,
        audio_buffer: None,
        model: Some(model.to_string()),
        base_url: format!("{}/v1", server.uri()),
        api_key: String::new(),
        languages: vec![syntheo_language::ISO639::Fr.into()],
        keywords: vec![],
        num_speakers: None,
        min_speakers: None,
        max_speakers: None,
    }
}

/// Partie `file` du corps multipart reçu : ses en-têtes et son contenu.
struct FilePart {
    headers: String,
    data: Vec<u8>,
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn file_part(request: &Request) -> FilePart {
    let content_type = request
        .headers
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .expect("multipart content type");
    let boundary = content_type
        .split("boundary=")
        .nth(1)
        .expect("multipart boundary");
    let body = &request.body;
    let start = find(body, b"name=\"file\"").expect("file part");
    let header_end = start + find(&body[start..], b"\r\n\r\n").expect("part headers");
    let data_start = header_end + 4;
    let closing = format!("\r\n--{boundary}");
    let data_end = data_start + find(&body[data_start..], closing.as_bytes()).expect("part end");
    FilePart {
        headers: String::from_utf8_lossy(&body[start..header_end]).into_owned(),
        data: body[data_start..data_end].to_vec(),
    }
}

async fn only_upload(server: &MockServer) -> FilePart {
    let requests = server.received_requests().await.expect("recorded requests");
    assert_eq!(requests.len(), 1, "one upload expected");
    file_part(&requests[0])
}

/// Le contenu envoyé est un MP3 de son seul, sans aucune boîte vidéo du
/// conteneur d'origine, et il se décode comme la seconde de sinus.
fn assert_audio_only_mp3(part: &FilePart) {
    assert!(
        part.headers.contains("Content-Type: audio/mpeg"),
        "{}",
        part.headers
    );
    assert!(part.headers.contains(".mp3\""), "{}", part.headers);
    for video_box in [&b"avc1"[..], b"vide", b"moov", b"ftyp"] {
        assert!(
            find(&part.data, video_box).is_none(),
            "{} found in the upload",
            String::from_utf8_lossy(video_box)
        );
    }
    let source = syntheo_audio_utils::source_from_bytes(part.data.clone()).expect("decodable mp3");
    assert!(!source.has_non_audio_track());
    let rate = f64::from(u32::from(syntheo_audio_utils::Source::sample_rate(&source)));
    let seconds = source.count() as f64 / rate;
    assert!((0.9..1.3).contains(&seconds), "{seconds} s of audio");
}

#[tokio::test]
async fn video_file_sends_only_its_audio_track() {
    let server = fake_server().await;
    let mut params = params(&server, "mistralai/Voxtral-Mini-3B-2507");
    params.file_path = VIDEO_THEN_AUDIO_MP4.to_string();

    let output = run_batch(Arc::new(SilentRuntime), params).await.unwrap();

    assert_audio_only_mp3(&only_upload(&server).await);
    let transcript = &output.response.results.channels[0].alternatives[0].transcript;
    assert_eq!(transcript, "bonjour");
}

// Fichier déposé sans chemin ou import d'un agent (AGENT_RECORDING_EXTENSIONS) :
// le tampon en mémoire suit la même règle.
#[tokio::test]
async fn video_in_memory_sends_only_its_audio_track() {
    let server = fake_server().await;
    let mut params = params(&server, "mistralai/Voxtral-Mini-3B-2507");
    params.audio_buffer = Some(AudioBuffer::new(
        std::fs::read(VIDEO_THEN_AUDIO_MP4).unwrap(),
        "point-hebdo-fictif.mp4".to_string(),
    ));

    run_batch(Arc::new(SilentRuntime), params).await.unwrap();

    assert_audio_only_mp3(&only_upload(&server).await);
}

// Un modèle à transcription progressive lit d'ordinaire le fichier d'origine :
// une vidéo passe quand même par l'envoi direct, en son seul.
#[tokio::test]
async fn video_skips_progressive_streaming_of_the_original_file() {
    let server = fake_server().await;
    let mut params = params(&server, "gpt-4o-transcribe");
    params.file_path = VIDEO_THEN_AUDIO_MP4.to_string();

    let _ = run_batch(Arc::new(SilentRuntime), params).await;

    assert_audio_only_mp3(&only_upload(&server).await);
}

/// WAV PCM 16 bits mono d'une seconde.
fn sine_wav() -> Vec<u8> {
    let rate = 16_000u32;
    let data_len = rate * 2;
    let mut wav = Vec::with_capacity(44 + data_len as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_len).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes());
    wav.extend_from_slice(&rate.to_le_bytes());
    wav.extend_from_slice(&(rate * 2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    for index in 0..rate {
        let phase = (index as f32 / rate as f32) * 440.0 * std::f32::consts::TAU;
        wav.extend_from_slice(&((phase.sin() * 8_000.0) as i16).to_le_bytes());
    }
    wav
}

#[tokio::test]
async fn audio_only_file_is_sent_unchanged() {
    let server = fake_server().await;
    let dir = tempfile::tempdir().unwrap();
    let wav_path = dir.path().join("point-hebdo-fictif.wav");
    let wav = sine_wav();
    std::fs::write(&wav_path, &wav).unwrap();
    let mut params = params(&server, "mistralai/Voxtral-Mini-3B-2507");
    params.file_path = wav_path.to_string_lossy().into_owned();

    run_batch(Arc::new(SilentRuntime), params).await.unwrap();

    let part = only_upload(&server).await;
    assert!(
        part.headers.contains("Content-Type: audio/wav"),
        "{}",
        part.headers
    );
    assert!(
        part.headers.contains("filename=\"point-hebdo-fictif.wav\""),
        "{}",
        part.headers
    );
    assert_eq!(part.data, wav);
}
