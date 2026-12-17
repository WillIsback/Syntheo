import { Trans, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Streamdown } from "streamdown";

import { AttachmentResolverContext } from "@syntheo/editor/node-views";
import { streamdownIcons } from "@syntheo/ui/components/streamdown-icons";
import { Button } from "@syntheo/ui/components/ui/button";
import { cn } from "@syntheo/utils";

import { streamdownComponents } from "../streamdown";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";
import { useAttachmentResolver } from "~/session/hooks/useAttachmentResolver";
import {
  currentMarkdownForReview,
  proposalMarkdownToApply,
} from "~/session/proposal-attachment-images";
import {
  applyProposalReview,
  declineProposalReview,
  diffMarkdownLines,
  type MarkdownDiffChunk,
} from "~/session/proposal-review";
import { htmlAsText } from "~/session/proposal-review-html-text";
import {
  usePendingSessionProposals,
  useProposalImageContext,
} from "~/session/queries";
import { summaryRehypePlugins } from "~/shared/safe-markdown";

type SummaryProposal = {
  id: string;
  currentMarkdown: string;
  proposedMarkdown: string;
  /** Contexte d'images pas encore chargé : aucun diff n'est montré. */
  loading: boolean;
};

// Proposition de réécriture en attente sur le compte-rendu affiché : celle
// du chat (instantanée, dans le store) ou, à défaut, celle enregistrée en
// base (CLI, MCP, ou après un redémarrage). Les deux côtés passent par le
// rapprochement des images de l'application (issue 800) : le côté proposé est
// exactement le Markdown que l'application donne à md2json, avec le même
// corps et les mêmes identifiants connus ; le côté actuel reprend l'identifiant
// et la largeur des images de la note (issue 697), pour qu'une image
// inchangée ne paraisse pas modifiée.
export function useSummaryProposal(
  sessionId: string,
  enhancedNoteId: string,
): SummaryProposal | null {
  const edit = usePendingEditStore((state) => {
    for (const pending of state.edits.values()) {
      if (
        pending.sessionId === sessionId &&
        pending.target.kind === "summary" &&
        pending.target.enhancedNoteId === enhancedNoteId
      ) {
        return pending;
      }
    }
    return null;
  });
  const stored = usePendingSessionProposals(sessionId).find(
    (proposal) =>
      proposal.kind === "summary_replace" &&
      proposal.status === "pending" &&
      proposal.targetId === enhancedNoteId,
  );
  const pending = edit
    ? {
        id: edit.requestId,
        currentMarkdown: edit.currentContent,
        proposedMarkdown: edit.proposedContent,
      }
    : stored
      ? {
          id: stored.id,
          currentMarkdown: stored.currentMarkdown,
          proposedMarkdown: stored.proposedMarkdown,
        }
      : null;
  const context = useProposalImageContext(
    pending
      ? { proposalId: pending.id, sessionId, targetId: enhancedNoteId }
      : null,
  );

  const id = pending?.id;
  const current = pending?.currentMarkdown;
  const proposed = pending?.proposedMarkdown;
  return useMemo(() => {
    if (id === undefined || current === undefined || proposed === undefined) {
      return null;
    }
    if (!context) {
      return {
        id,
        currentMarkdown: "",
        proposedMarkdown: "",
        loading: true,
      };
    }
    return {
      id,
      currentMarkdown: currentMarkdownForReview(current, context),
      proposedMarkdown: proposalMarkdownToApply(proposed, context),
      loading: false,
    };
  }, [id, current, proposed, context]);
}

// Revue d'une proposition dans l'étape Synthèse : le diff est rendu en
// markdown (comme le compte-rendu), suppressions barrées, ajouts surlignés,
// avec Refuser / Appliquer. Remplace l'onglet de diff en markdown brut.
// Une image jointe s'y affiche si la session connaît sa pièce jointe
// (issue 697).
export function SummaryProposalReview({
  sessionId,
  proposal,
}: {
  sessionId: string;
  proposal: SummaryProposal;
}) {
  const { t } = useLingui();
  const resolveAttachment = useAttachmentResolver(sessionId);
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Le HTML est montré en texte, comme md2json l'enregistre (issue 864).
  const chunks = useMemo(
    () =>
      diffMarkdownLines(
        htmlAsText(proposal.currentMarkdown),
        htmlAsText(proposal.proposedMarkdown),
      ),
    [proposal.currentMarkdown, proposal.proposedMarkdown],
  );

  const review = async (approved: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await (approved ? applyProposalReview : declineProposalReview)(
        proposal.id,
        queryClient,
      );
    } catch (error) {
      console.error("[living-document] failed to review proposal", error);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={t`Proposed summary edit`}
      data-proposal-review
      className="border-border bg-card flex flex-col rounded-[14px] border"
    >
      <header className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
        <div className="min-w-0">
          <p className="text-foreground text-[13px] font-medium">
            <Trans>Proposed edit to the summary</Trans>
          </p>
          <p className="text-muted-foreground text-[12px]">
            <Trans>
              Removed text is struck through, added text is highlighted.
            </Trans>
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void review(false)}
          >
            <Trans>Decline</Trans>
          </Button>
          {/* Un seul bouton primary par écran : c'est celui de la capsule. */}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || proposal.loading}
            onClick={() => void review(true)}
          >
            <Trans>Apply to summary</Trans>
          </Button>
        </div>
      </header>
      {failed ? (
        <p
          role="alert"
          className="border-alert-border bg-alert text-alert-foreground border-b px-4 py-2 text-[13px]"
        >
          <Trans>This edit could not be saved. Try again.</Trans>
        </p>
      ) : null}
      <AttachmentResolverContext.Provider value={resolveAttachment}>
        <div
          aria-busy={proposal.loading}
          className="flex flex-col gap-1.5 px-4 py-3"
        >
          {chunks.map((chunk, index) =>
            chunk.text.trim() ? <DiffChunk key={index} chunk={chunk} /> : null,
          )}
        </div>
      </AttachmentResolverContext.Provider>
    </section>
  );
}

function DiffChunk({ chunk }: { chunk: MarkdownDiffChunk }) {
  const { t } = useLingui();
  const markdown = (
    <Streamdown
      icons={streamdownIcons}
      components={streamdownComponents}
      rehypePlugins={summaryRehypePlugins}
      className={cn(["note-typography", "flex flex-col"])}
      linkSafety={{ enabled: false }}
    >
      {chunk.text}
    </Streamdown>
  );

  if (chunk.type === "removed") {
    return (
      // Une image retirée est estompée et barrée d'un cadre pointillé : un
      // simple liseré ne la distinguait pas d'une image gardée (issue 864).
      <del
        data-removed-images="dimmed"
        className="border-destructive/60 bg-destructive/5 text-muted-foreground [&_img]:outline-destructive/60 block rounded-r-md border-l-2 pl-3 line-through [&_img]:opacity-40 [&_img]:outline-2 [&_img]:outline-offset-2 [&_img]:grayscale [&_img]:outline-dashed"
      >
        <span className="sr-only">{t`Removed:`}</span>
        {markdown}
      </del>
    );
  }
  if (chunk.type === "added") {
    return (
      <ins className="border-primary bg-accent/60 block rounded-r-md border-l-2 pl-3 no-underline">
        <span className="sr-only">{t`Added:`}</span>
        {markdown}
      </ins>
    );
  }
  return <div>{markdown}</div>;
}
