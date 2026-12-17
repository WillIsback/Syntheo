import { Trans, useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { Pause } from "@syntheo/ui/components/icons";
import { cn } from "@syntheo/utils";

import { ChannelToggles } from "./channel-toggles";
import { DrawButton } from "./draw-button";
import { LevelMeter } from "./level-meter";
import { NOTE_STAGES, type NoteStage } from "./stage";

import {
  ariaShortcut,
  formatShortcutKeys,
  type ShortcutId,
  type ShortcutPlatform,
  shortcutTooltip,
} from "~/shared/shortcuts";

export { type NoteStage } from "./stage";

// Kanji d'ornement devant chaque étape (identite.md § Clins d'œil).
export const STAGE_KANJI: Record<NoteStage, string> = {
  prepare: "備",
  listen: "聴",
  synthesis: "結",
};

export type CapsuleListening = {
  seconds?: number;
  amplitude?: number;
  // Micro coupé ; `speakerMuted` : son système coupé (issue 447).
  muted: boolean;
  speakerMuted?: boolean;
  finalizing: boolean;
  // Pause dans la même session (issue 353) : aucune capture ouverte.
  paused?: boolean;
  // Arrêt de la capture et enregistrement du transcript avant la pause.
  pausing?: boolean;
  // Reprise demandée, nouvelle capture en cours d'ouverture.
  resuming?: boolean;
  // Chrono et vumètre branchés directement sur l'écoute : ils changent
  // chaque seconde et dix fois par seconde, la capsule n'a pas à suivre.
  elapsed?: ReactNode;
  meter?: ReactNode;
};

export type CapsuleActions = {
  onCancel?: () => void;
  onStart: () => void;
  startDisabled?: boolean;
  onStop: () => void;
  onPause?: () => void;
  onResume?: () => void;
  // Couper ou rétablir le micro et le son système (issue 447).
  onToggleMic?: () => void;
  onToggleSpeaker?: () => void;
  // Ouvrir un dessin au curseur de la note, sans arrêter l'écoute (issue 756).
  onDraw?: () => void;
  // Note sans compte rendu (par exemple après avoir quitté l'application
  // pendant une pause) : reprendre l'écoute ou générer le compte rendu.
  onResumeListening?: () => void;
  onGenerateSummary?: () => void;
  generateSummaryDisabled?: boolean;
  onCopy: () => void;
  copyDisabled?: boolean;
  onExport: () => void;
  // Absent quand la synthèse est coupée par l'administration (issue 718).
  onAsk?: () => void;
};

export function NoteCapsule({
  stage,
  listening,
  actions,
  automations,
  illustrate,
  importProgress,
  os = "pc",
}: {
  stage: NoteStage;
  listening?: CapsuleListening;
  actions: CapsuleActions;
  // Synthèse : menu « Automatisations » pour lancer une automatisation sur
  // cette note.
  automations?: ReactNode;
  // Synthèse : menu « Illustrer » (lot 11), entre « Exporter » et
  // « Demander à la note ».
  illustrate?: ReactNode;
  // Import audio en cours (issue 526) : remplace les actions de l'étape
  // jusqu'à la fin de l'import.
  importProgress?: ReactNode;
  os?: ShortcutPlatform;
}) {
  const { t } = useLingui();

  return (
    <div
      role="group"
      aria-label={t`Note capsule`}
      data-note-capsule
      data-stage={stage}
      data-importing={importProgress ? "" : undefined}
      className={cn([
        "bg-primary text-primary-foreground shadow-capsule rounded-pill pointer-events-auto",
        "flex max-w-full items-center gap-1.5 p-1.5 text-sm whitespace-nowrap",
      ])}
    >
      <CapsuleSteps stage={stage} />
      <span aria-hidden="true" className="bg-primary-foreground/30 h-5 w-px" />
      {importProgress ?? (
        <StageControls
          stage={stage}
          listening={listening}
          actions={actions}
          automations={automations}
          illustrate={illustrate}
          os={os}
        />
      )}
    </div>
  );
}

function StageControls({
  stage,
  listening,
  actions,
  automations,
  illustrate,
  os,
}: {
  stage: NoteStage;
  listening?: CapsuleListening;
  actions: CapsuleActions;
  automations?: ReactNode;
  illustrate?: ReactNode;
  os: ShortcutPlatform;
}) {
  const { t } = useLingui();

  return (
    <>
      {stage === "prepare" ? (
        <>
          {actions.onCancel ? (
            <CapsuleButton onClick={actions.onCancel}>
              <Trans>Cancel</Trans>
            </CapsuleButton>
          ) : null}
          <CapsuleButton
            tone="recording"
            onClick={actions.onStart}
            disabled={actions.startDisabled}
            shortcut="startListening"
            os={os}
          >
            <Trans>Begin listening</Trans>
          </CapsuleButton>
        </>
      ) : null}
      {stage === "listen" ? (
        <ListeningControls listening={listening} actions={actions} os={os} />
      ) : null}
      {stage === "synthesis" ? (
        <>
          {actions.onResumeListening ? (
            <CapsuleButton onClick={actions.onResumeListening}>
              <Trans>Resume listening</Trans>
            </CapsuleButton>
          ) : null}
          <CapsuleButton
            onClick={actions.onCopy}
            disabled={actions.copyDisabled}
          >
            <Trans>Copy</Trans>
          </CapsuleButton>
          <CapsuleButton
            onClick={actions.onExport}
            title={shortcutTooltip(t`Export`, "exportNote", os)}
            keyShortcut="exportNote"
            os={os}
          >
            <Trans>Export</Trans>
          </CapsuleButton>
          {automations}
          {illustrate}
          {actions.onGenerateSummary ? (
            <CapsuleButton
              tone="primary"
              onClick={actions.onGenerateSummary}
              disabled={actions.generateSummaryDisabled}
            >
              <Trans>Generate the summary</Trans>
            </CapsuleButton>
          ) : actions.onAsk ? (
            <CapsuleButton
              tone="primary"
              onClick={actions.onAsk}
              shortcut="askNote"
              os={os}
            >
              <Trans>Ask the note</Trans>
            </CapsuleButton>
          ) : null}
        </>
      ) : null}
    </>
  );
}

function ListeningControls({
  listening,
  actions,
  os,
}: {
  listening?: CapsuleListening;
  actions: CapsuleActions;
  os: ShortcutPlatform;
}) {
  const { t } = useLingui();
  const paused = listening?.paused === true;
  const pausing = listening?.pausing === true;
  const micMuted = listening?.muted === true;
  const speakerMuted = listening?.speakerMuted === true;

  return (
    <>
      <span className="flex items-center gap-2 px-2">
        {paused ? (
          // Indicateur et texte : l'état ne repose pas sur la seule couleur.
          <>
            <Pause
              aria-hidden="true"
              data-paused-indicator
              className="size-3.5"
            />
            <span role="status" className="text-[13px] font-semibold">
              <Trans>Paused</Trans>
            </span>
          </>
        ) : (
          <span
            aria-hidden="true"
            className="bg-recording size-2 rounded-full"
          />
        )}
        <span
          role="timer"
          aria-label={t`Listening time`}
          className={cn([
            "font-mono text-[13px] tabular-nums",
            paused && "opacity-70",
          ])}
        >
          {listening?.elapsed ?? formatElapsed(listening?.seconds ?? 0)}
        </span>
        {paused
          ? null
          : (listening?.meter ?? (
              // Niveau unique : le canal coupé n'y compte plus ; plat quand
              // les deux le sont.
              <LevelMeter
                amplitude={listening?.amplitude ?? 0}
                muted={micMuted && speakerMuted}
              />
            ))}
      </span>
      {!paused && actions.onToggleMic && actions.onToggleSpeaker ? (
        <ChannelToggles
          micMuted={micMuted}
          speakerMuted={speakerMuted}
          onToggleMic={actions.onToggleMic}
          onToggleSpeaker={actions.onToggleSpeaker}
          disabled={listening?.finalizing || pausing}
          os={os}
        />
      ) : null}
      {!paused && actions.onDraw ? (
        <DrawButton onClick={actions.onDraw} os={os} />
      ) : null}
      {paused ? (
        actions.onResume ? (
          <CapsuleButton
            tone="recording"
            onClick={actions.onResume}
            disabled={listening?.resuming}
            ariaLabel={t`Resume listening`}
          >
            <Trans>Resume listening</Trans>
          </CapsuleButton>
        ) : null
      ) : actions.onPause ? (
        <CapsuleButton
          onClick={actions.onPause}
          disabled={listening?.finalizing || pausing}
          ariaLabel={t`Pause listening`}
        >
          {pausing ? <Trans>Pausing…</Trans> : <Trans>Put on pause</Trans>}
        </CapsuleButton>
      ) : null}
      <CapsuleButton
        tone="primary"
        onClick={actions.onStop}
        disabled={paused ? listening?.resuming : listening?.finalizing}
      >
        {listening?.finalizing && !pausing && !paused ? (
          <Trans>Finishing…</Trans>
        ) : (
          <Trans>Finish</Trans>
        )}
      </CapsuleButton>
    </>
  );
}

function CapsuleSteps({ stage }: { stage: NoteStage }) {
  const { t } = useLingui();
  const labels: Record<NoteStage, string> = {
    prepare: t`Prepare`,
    listen: t`Listen`,
    synthesis: t`Synthesis`,
  };

  return (
    <ol
      aria-label={t`Note steps`}
      className="text-primary-foreground/70 flex items-center gap-1.5 pr-2.5 pl-2 text-[13px]"
    >
      {NOTE_STAGES.map((step, index) => {
        const current = step === stage;
        return (
          <li
            key={step}
            aria-current={current ? "step" : undefined}
            className={cn([
              "flex items-center gap-1.5",
              current && "text-primary-foreground font-semibold",
            ])}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="font-normal opacity-70">
                ·
              </span>
            ) : null}
            <span>
              <span
                aria-hidden="true"
                className="font-kanji mr-1 text-[11px] opacity-60"
              >
                {STAGE_KANJI[step]}
              </span>
              {labels[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function capsuleButtonClassName(
  tone: "ghost" | "primary" | "recording" = "ghost",
) {
  return cn([
    "rounded-pill inline-flex items-center px-3.5 py-[7px] transition-colors",
    "focus-visible:ring-primary-foreground focus-visible:ring-offset-primary focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
    "disabled:cursor-default disabled:opacity-60",
    tone === "ghost" && "hover:bg-primary-foreground/10",
    tone === "primary" &&
      "bg-primary-foreground text-primary hover:bg-primary-foreground/90 font-semibold",
    tone === "recording" &&
      "bg-recording text-background font-semibold hover:brightness-110",
  ]);
}

function CapsuleButton({
  children,
  onClick,
  disabled,
  shortcut,
  keyShortcut,
  title,
  os = "pc",
  tone = "ghost",
  ariaLabel,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  // Raccourci de la table unique (puce « Ctrl Maj N », aria-keyshortcuts).
  shortcut?: ShortcutId;
  // Raccourci annoncé sans puce (infobulle et aria-keyshortcuts seulement).
  keyShortcut?: ShortcutId;
  title?: string;
  os?: ShortcutPlatform;
  tone?: "ghost" | "primary" | "recording";
  ariaLabel?: string;
}) {
  const announced = shortcut ?? keyShortcut;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title}
      aria-keyshortcuts={announced ? ariaShortcut(announced, os) : undefined}
      className={capsuleButtonClassName(tone)}
    >
      {children}
      {shortcut ? (
        <kbd
          aria-hidden="true"
          className="ml-1.5 font-[inherit] text-[11px] font-normal opacity-60"
        >
          {formatShortcutKeys(shortcut, os)}
        </kbd>
      ) : null}
    </button>
  );
}

export function formatElapsed(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");

  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(rest)}`
    : `${pad(minutes)}:${pad(rest)}`;
}
