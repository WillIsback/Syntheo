import { t } from "@lingui/core/macro";
import { Channel } from "@tauri-apps/api/core";
import { platform } from "@tauri-apps/plugin-os";
import { useRef } from "react";

import {
  commands as dictation,
  type RecordingUpdate,
} from "@syntheo/plugin-dictation";
import { commands as permissions } from "@syntheo/plugin-permissions";
import { commands as shortcuts, events } from "@syntheo/plugin-shortcut";
import { commands as transcription } from "@syntheo/plugin-transcription";
import { isCleartextRemoteUrl } from "@syntheo/provider-validation";
import { toast } from "@syntheo/ui/components/ui/toast";
import { useMountEffect } from "@syntheo/ui/hooks/use-mount-effect";

import { DictationController } from "./controller";
import { waitForDictationPanel } from "./panel";
import { describeDictationError } from "./shortcut-error";
import { useDictationStatus } from "./state";

import { useSettingsReady } from "~/settings/queries";
import { useConfigValue } from "~/shared/config";
import { useListener } from "~/stt/contexts";
import { notifyDictationUsesServerOnce } from "~/stt/dictation-server-notice";
import { getTranscriptionKeyMissingMessage } from "~/stt/transcription-key";
import { canStreamFile } from "~/stt/transcription-route";
import { useRunBatch } from "~/stt/useRunBatch";
import { useSTTConnection } from "~/stt/useSTTConnection";
export { useDictationStatus } from "./state";

let lifecycle: Promise<void> = Promise.resolve();

export function waitForDictationCleanup() {
  return lifecycle;
}

export function DictationLifecycle() {
  const settingsReady = useSettingsReady();
  const enabled = useConfigValue("dictation_enabled");
  const shortcut = useConfigValue("dictation_shortcut");
  const handsFree = useConfigValue("dictation_hands_free");
  const capturingShortcut = useDictationStatus(
    (state) => state.capturingShortcut,
  );
  const retry = useDictationStatus((state) => state.retry);
  const meetingActive = useListener(
    (state) => state.live.status !== "inactive" || state.live.loading,
  );

  // Syntheo n'a pas de compte : la dictée ne dépend pas d'une session.
  if (!settingsReady || !enabled) return null;
  return (
    <TranscriptRetention key="local">
      {!meetingActive && !capturingShortcut && (
        <ActiveDictation
          key={`${shortcut}:${handsFree}:${retry}`}
          shortcut={shortcut}
          handsFree={handsFree}
        />
      )}
    </TranscriptRetention>
  );
}

function TranscriptRetention({ children }: { children: React.ReactNode }) {
  useMountEffect(() => () => {
    useDictationStatus.setState({ lastTranscript: "" });
  });
  return children;
}

function unwrap<T>(
  result: { status: "ok"; data: T } | { status: "error"; error: string },
): T {
  if (result.status === "error") throw new Error(result.error);
  return result.data;
}

function ActiveDictation({
  shortcut,
  handsFree,
}: {
  shortcut: string;
  handsFree: boolean;
}) {
  const id = useRef(`system-dictation-${crypto.randomUUID()}`).current;
  const runBatch = useRunBatch(id);
  const stopTranscription = useListener((state) => state.stopTranscription);
  const microphone = useConfigValue("microphone_device");
  const livePreview = useConfigValue("dictation_live_preview");
  const dictionary = useConfigValue("personalization_dictionary_terms");
  const languages = useConfigValue("spoken_languages");
  const onDeviceChosen = !!useConfigValue("stt_on_device");
  const { serverConn: conn, serverKeyMissing } = useSTTConnection();
  const current = useRef({
    runBatch,
    microphone,
    livePreview,
    languages,
    dictionary,
    conn,
    serverKeyMissing,
    onDeviceChosen,
  });
  current.current = {
    runBatch,
    microphone,
    livePreview,
    languages,
    dictionary,
    conn,
    serverKeyMissing,
    onDeviceChosen,
  };

  useMountEffect(() => {
    let disposed = false;
    let armed = false;
    let target = "";
    let finalTranscript: string | null = null;
    let unlisten: (() => void) | undefined;
    let abort = new AbortController();
    let presentation: Promise<void> = Promise.resolve();
    const onError = (error: unknown) => {
      if (disposed) return;
      // Issue 713 : message traduit, sans l'adresse du serveur ; refus du
      // raccourci traduits aussi (passe QA 0.8.1-1).
      const message = describeDictationError(error);
      useDictationStatus.setState({ error: message });
      toast.error(message);
    };
    const controller = new DictationController({
      handsFree,
      start: async () => {
        abort = new AbortController();
        finalTranscript = null;
        const recordingAbort = abort;
        const owner = `${id}:${crypto.randomUUID()}`;
        const {
          microphone,
          livePreview,
          conn,
          serverKeyMissing,
          languages,
          dictionary,
          onDeviceChosen,
        } = current.current;
        // Serveur sans clé que la sonde voit refuser (issue 943) : rien ne
        // part, la clé manque.
        if (!conn && serverKeyMissing)
          throw new Error(getTranscriptionKeyMissingMessage());
        // Sans endpoint on-prem, rien ne pourrait transcrire l'enregistrement :
        // on refuse avant d'ouvrir le micro.
        if (!conn)
          throw new Error(
            "Configurez un endpoint de transcription on-prem dans Réglages > IA avant de dicter.",
          );
        // Story 12 : « Sur ce poste » ne transcrit pas la dictée.
        notifyDictationUsesServerOnce({
          onDeviceChosen,
          serverConfigured: true,
        });
        useDictationStatus.setState({
          owner,
          error: null,
          text: "",
          partial: "",
          amplitude: 0,
          microphone: microphone || "Default microphone",
          previewEnabled: livePreview,
          previewUnavailable: false,
          cleartextHost: cleartextHostOf(conn.baseUrl),
          expanded: livePreview,
        });
        if (platform() === "macos") {
          const permission = unwrap(
            await permissions.checkPermission("microphone"),
          );
          if (permission !== "authorized")
            throw new Error(
              "Enable microphone permission in Settings > Permissions before dictating.",
            );
        }
        const capture = unwrap(await transcription.getCaptureState());
        if (capture !== "inactive")
          throw new Error(
            "Dictation is unavailable while Syntheo is recording a meeting.",
          );
        abort.signal.throwIfAborted();
        target = unwrap(await dictation.captureTarget());
        // Seuls les endpoints configurés par l'utilisateur alimentent
        // l'aperçu en direct.
        const preview = {
          provider: conn.provider,
          baseUrl: conn.baseUrl,
          apiKey: conn.apiKey ?? "",
          params: {
            model: conn.model,
            channels: 1,
            sample_rate: 16000,
            languages: languages || [],
            keywords: dictionary || [],
            num_speakers: 1,
            min_speakers: null,
            max_speakers: null,
            custom_query: null,
          },
        };
        abort.signal.throwIfAborted();
        await waitForDictationPanel(owner, abort.signal);
        abort.signal.throwIfAborted();
        unwrap(
          await dictation.startSystemRecording(
            microphone || null,
            id,
            preview,
            new Channel<RecordingUpdate>((update) => {
              if (
                disposed ||
                recordingAbort.signal.aborted ||
                recordingAbort !== abort
              )
                return;
              if (
                !["starting", "recording"].includes(
                  useDictationStatus.getState().phase,
                )
              )
                return;
              if (update.type === "amplitude")
                useDictationStatus.setState({ amplitude: update.amplitude });
              else if (!livePreview) return;
              else if (update.type === "transcript")
                useDictationStatus.setState({
                  text: update.text,
                  partial: update.partial,
                });
              else
                useDictationStatus.setState({
                  previewUnavailable: true,
                  partial: "",
                });
            }),
          ),
        );
      },
      stop: async () => {
        const recorded = unwrap(await dictation.stopRecording(id));
        finalTranscript = recorded.transcript ?? null;
        return {
          data_base64: recorded.audioBase64,
          file_name: "dictation.wav",
        };
      },
      cancel: async () => {
        unwrap(await dictation.cancelRecording(id));
      },
      transcribe: async (audio) => {
        if (finalTranscript !== null) return finalTranscript;
        // Sans transcription en direct, il faut un modèle par lot : un modèle
        // temps réel seul ne peut pas reprendre l'enregistrement (issue 463).
        const { conn } = current.current;
        if (conn && canStreamFile(conn.provider, conn.model))
          throw new Error(
            t`The live transcription of this dictation was interrupted, and this model can't transcribe the recording afterwards. Try again.`,
          );
        let text = "";
        await current.current.runBatch("", {
          audio,
          signal: abort.signal,
          deferAudioFinalization: true,
          notifyOnCompletion: false,
          numSpeakers: 1,
          handlePersist: (words) => {
            text = words
              .slice()
              .sort((a, b) => a.start_ms - b.start_ms)
              .map((word) => word.text)
              .join("")
              .replace(/\s+/gu, " ")
              .trim();
          },
        });
        return text;
      },
      insert: async (text) => {
        if (!disposed) unwrap(await dictation.insertText(target, text));
      },
      onTranscript: (lastTranscript) => {
        if (!disposed) useDictationStatus.setState({ lastTranscript });
      },
      onError,
      onPhase: (phase) => {
        if (!disposed)
          useDictationStatus.setState({
            phase,
            ...(phase === "idle"
              ? {
                  owner: null,
                  presentedOwner: null,
                  text: "",
                  partial: "",
                  amplitude: 0,
                }
              : {}),
            ...(phase === "starting" &&
            useDictationStatus.getState().phase === "idle"
              ? { owner: null }
              : {}),
          });
        presentation = presentation
          .then(async () => {
            try {
              unwrap(await shortcuts.setActive(phase !== "idle" && !disposed));
            } catch (error) {
              onError(error);
            }
          })
          .catch(onError);
      },
    });
    const cancel = () => {
      abort.abort();
      void controller.cancel();
      void stopTranscription(id).catch(onError);
    };

    lifecycle = lifecycle
      .then(async () => {
        if (disposed) return;
        unlisten = await events.shortcutEvent.listen(({ payload }) => {
          if (
            disposed ||
            !armed ||
            useDictationStatus.getState().capturingShortcut
          )
            return;
          if (payload.type === "pressed") controller.press();
          else if (payload.type === "released") controller.release();
          else cancel();
        });
        if (disposed) {
          unlisten();
          return;
        }
        unwrap(await shortcuts.configure(shortcut));
        armed = !disposed;
        if (!disposed)
          useDictationStatus.setState({
            ready: true,
            error: null,
            cancel,
            finish: () => controller.release(true),
          });
      })
      .catch(onError);

    return () => {
      disposed = true;
      armed = false;
      unlisten?.();
      cancel();
      useDictationStatus.setState({
        ready: false,
        phase: "idle",
        lastTranscript: useDictationStatus.getState().lastTranscript,
        cancel: null,
        finish: null,
        owner: null,
        text: "",
        partial: "",
      });
      lifecycle = lifecycle
        .then(async () => {
          unlisten?.();
          await controller.cancel();
          await presentation;
          unwrap(await shortcuts.configure(null));
        })
        .catch(() => {});
    };
  });
  return null;
}

/** Issue 665 : hôte du serveur si l'audio part en HTTP clair hors de ce
 * poste, pour le rappel du panneau de dictée. */
export function cleartextHostOf(
  baseUrl: string | null | undefined,
): string | null {
  if (!baseUrl || !isCleartextRemoteUrl(baseUrl)) return null;
  try {
    return new URL(baseUrl).host;
  } catch {
    return null;
  }
}
