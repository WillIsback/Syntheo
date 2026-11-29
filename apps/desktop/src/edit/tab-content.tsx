import { Trans } from "@lingui/react/macro";
import { MultiFileDiff } from "@pierre/diffs/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { Button } from "@syntheo/ui/components/ui/button";

import { useStrictModeUnmount } from "./hooks";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";
import {
  currentMarkdownForReview,
  proposalMarkdownToApply,
} from "~/session/proposal-attachment-images";
import {
  applyProposalReview,
  declineProposalReview,
  shouldAutoDeclineProposal,
} from "~/session/proposal-review";
import {
  loadSessionProposal,
  useEnhancedNote,
  useProposalImageContext,
  useSessionSummary,
} from "~/session/queries";
import { StandardContentWrapper } from "~/shared/main";
import { describeServiceError } from "~/shared/service-error";
import type { Tab } from "~/store/zustand/tabs";

type EditTab = Extract<Tab, { type: "edit" }>;

export function TabContentEdit({ tab }: { tab: EditTab }) {
  const storeEdit = usePendingEditStore((state) =>
    state.edits.get(tab.requestId),
  );
  const { data: proposal, isLoading } = useQuery({
    queryKey: ["session-proposal", tab.requestId],
    queryFn: () => loadSessionProposal(tab.requestId),
    enabled: !storeEdit,
  });
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const edit = storeEdit
    ? {
        sessionId: storeEdit.sessionId,
        targetId:
          storeEdit.target.kind === "summary"
            ? storeEdit.target.enhancedNoteId
            : "",
        target: storeEdit.target,
        currentContent: storeEdit.currentContent,
        proposedContent: storeEdit.proposedContent,
        source: storeEdit.source ?? "chat",
      }
    : proposal && proposal.status === "pending"
      ? {
          sessionId: proposal.sessionId,
          targetId: proposal.targetId,
          target:
            proposal.kind === "memo_replace"
              ? ({ kind: "memo" } as const)
              : {
                  kind: "summary" as const,
                  enhancedNoteId: proposal.targetId,
                },
          currentContent: proposal.currentMarkdown,
          proposedContent: proposal.proposedMarkdown,
          source: proposal.source,
        }
      : null;

  const session = useSessionSummary(edit?.sessionId ?? "");
  const summary = useEnhancedNote(
    edit?.target.kind === "summary" ? edit.target.enhancedNoteId : "",
  );
  const sessionTitle = session?.title.trim() || null;
  const summaryTitle = summary?.title.trim() || null;
  const isMemo = edit?.target.kind === "memo";
  // Les deux côtés du diff passent par le rapprochement des images de
  // l'application (issue 800) : le côté proposé est le Markdown que
  // l'application donne à md2json, le côté actuel reprend l'identifiant et la
  // largeur des images de la note.
  const imageContext = useProposalImageContext(
    edit
      ? {
          proposalId: tab.requestId,
          sessionId: edit.sessionId,
          targetId: edit.targetId,
        }
      : null,
  );

  const declineOnUnmount = useCallback(() => {
    const still = usePendingEditStore.getState().edits.get(tab.requestId);
    if (still && shouldAutoDeclineProposal(still.source)) {
      void declineProposalReview(tab.requestId, queryClient);
    }
  }, [queryClient, tab.requestId]);
  useStrictModeUnmount(declineOnUnmount);

  const currentContent = edit?.currentContent;
  const proposedContent = edit?.proposedContent;
  const oldFile = useMemo(
    () =>
      currentContent !== undefined && imageContext
        ? {
            name: isMemo ? "memo.md" : "summary.md",
            contents: currentMarkdownForReview(
              currentContent || "",
              imageContext,
            ),
          }
        : null,
    [currentContent, imageContext, isMemo],
  );
  const newFile = useMemo(
    () =>
      proposedContent !== undefined && imageContext
        ? {
            name: isMemo ? "memo.md" : "summary.md",
            contents: proposalMarkdownToApply(proposedContent, imageContext),
          }
        : null,
    [proposedContent, imageContext, isMemo],
  );

  const review = async (approved: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (approved) {
        await applyProposalReview(tab.requestId, queryClient);
      } else {
        await declineProposalReview(tab.requestId, queryClient);
      }
    } catch (cause) {
      // Issue 713 : message traduit, sans détail brut.
      setError(describeServiceError(cause));
      setBusy(false);
    }
  };

  if (!edit && !storeEdit && isLoading) {
    return (
      <StandardContentWrapper>
        <div className="text-muted-foreground flex h-full items-center justify-center">
          <Trans>Loading edit…</Trans>
        </div>
      </StandardContentWrapper>
    );
  }

  if (!edit) {
    return (
      <StandardContentWrapper>
        <div className="text-muted-foreground flex h-full items-center justify-center">
          <Trans>This edit is no longer pending.</Trans>
        </div>
      </StandardContentWrapper>
    );
  }

  return (
    <StandardContentWrapper>
      <div className="flex h-full flex-col">
        <div className="border-border flex items-start justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-foreground text-[13px] font-medium">
              {sessionTitle ?? <Trans>Untitled session</Trans>}
            </div>
            <div className="text-muted-foreground text-[12px]">
              {isMemo ? (
                <Trans>Memo</Trans>
              ) : (
                (summaryTitle ?? <Trans>Summary</Trans>)
              )}
            </div>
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
            {/* Sans contexte d'images (pas encore chargé, ou requête en
                échec après les réessais), le diff n'est pas montré : seul
                « Apply » attend, « Decline » reste possible (issue 800). */}
            <Button
              type="button"
              size="sm"
              disabled={busy || !oldFile || !newFile}
              onClick={() => void review(true)}
            >
              {isMemo ? (
                <Trans>Apply to memo</Trans>
              ) : (
                <Trans>Apply to summary</Trans>
              )}
            </Button>
          </div>
        </div>
        {error ? (
          <div className="border-alert-border bg-alert text-alert-foreground px-4 py-2 text-[13px]">
            {error}
          </div>
        ) : null}
        {oldFile && newFile ? (
          <div className="flex-1 overflow-auto">
            <MultiFileDiff
              oldFile={oldFile}
              newFile={newFile}
              options={{ diffStyle: "unified" }}
            />
          </div>
        ) : (
          <div
            aria-busy
            className="text-muted-foreground flex flex-1 items-center justify-center"
          >
            <Trans>Loading edit…</Trans>
          </div>
        )}
      </div>
    </StandardContentWrapper>
  );
}
