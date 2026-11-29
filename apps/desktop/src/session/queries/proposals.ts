import { useQuery } from "@tanstack/react-query";

import { commands } from "@syntheo/plugin-session";

import { liveQueryClient } from "~/db";
import { enqueueDatabaseWrite } from "~/db/write-queue";
import { loadKnownAttachmentIds } from "~/session/attachment-ids";
import {
  type ProposalImageContext,
  proposalDocument,
  proposalMarkdownToApply,
} from "~/session/proposal-attachment-images";
import { updateEnhancedNoteContent } from "~/session/queries/enhanced-notes";
import { updateSession } from "~/session/queries/sessions";

export type SessionProposalRecord = {
  id: string;
  sessionId: string;
  kind: "summary_replace" | "memo_replace" | string;
  targetId: string;
  baseUpdatedAt: string;
  currentMarkdown: string;
  proposedMarkdown: string;
  status: "pending" | "applied" | "declined" | string;
  source: string;
  createdAt: string;
  updatedAt: string;
};

type ProposalSqlRow = {
  id: string;
  session_id: string;
  kind: string;
  target_id: string;
  base_updated_at: string;
  current_markdown: string;
  proposed_markdown: string;
  status: string;
  source: string;
  created_at: string;
  updated_at: string;
};

const PROPOSAL_COLUMNS = `
  SELECT
    id,
    session_id,
    kind,
    target_id,
    base_updated_at,
    current_markdown,
    proposed_markdown,
    status,
    source,
    created_at,
    updated_at
  FROM session_proposals
`;

export async function loadSessionProposal(
  proposalId: string,
): Promise<SessionProposalRecord | null> {
  const rows = await liveQueryClient.execute<ProposalSqlRow>(
    `${PROPOSAL_COLUMNS}
     WHERE id = ?
     LIMIT 1`,
    [proposalId],
  );
  return rows[0] ? mapProposal(rows[0]) : null;
}

async function loadPendingSessionProposals(
  sessionId: string,
): Promise<SessionProposalRecord[]> {
  const rows = await liveQueryClient.execute<ProposalSqlRow>(
    `${PROPOSAL_COLUMNS}
     WHERE session_id = ? AND status = 'pending'
     ORDER BY created_at DESC, id DESC`,
    [sessionId],
  );
  return rows.map(mapProposal);
}

function sessionProposalsQueryKey(sessionId: string) {
  return ["session-proposals", sessionId] as const;
}

export function usePendingSessionProposals(
  sessionId: string,
): SessionProposalRecord[] {
  const { data = [] } = useQuery({
    queryKey: sessionProposalsQueryKey(sessionId),
    queryFn: () => loadPendingSessionProposals(sessionId),
    enabled: Boolean(sessionId),
    refetchOnWindowFocus: true,
    refetchInterval: 4000,
  });
  return sessionId ? data : [];
}

export async function persistChatSessionProposal(input: {
  id: string;
  sessionId: string;
  kind: "summary_replace" | "memo_replace";
  targetId: string;
  currentMarkdown: string;
  proposedMarkdown: string;
}): Promise<void> {
  const baseUpdatedAt =
    (
      await loadTarget({
        targetId: input.targetId,
        sessionId: input.sessionId,
      })
    )?.updatedAt ?? "";
  await enqueueDatabaseWrite(`session:${input.sessionId}`, async () => {
    const result = await commands.persistChatSessionProposal({
      id: input.id,
      session_id: input.sessionId,
      kind: input.kind,
      target_id: input.targetId,
      base_updated_at: baseUpdatedAt,
      current_markdown: input.currentMarkdown,
      proposed_markdown: input.proposedMarkdown,
      source: "chat",
    });
    if (result.status === "error") throw new Error(result.error);
  });
}

export async function applySessionProposal(proposalId: string): Promise<void> {
  const proposal = await loadSessionProposal(proposalId);
  if (!proposal) {
    throw new Error("Proposal not found");
  }
  if (proposal.status === "applied") {
    return;
  }
  if (proposal.status !== "pending") {
    throw new Error(`Proposal is ${proposal.status}`);
  }

  const target = await loadTarget(proposal);
  if (target?.updatedAt && target.updatedAt !== proposal.baseUpdatedAt) {
    throw new Error(
      "This proposal is stale. The meeting changed after it was created.",
    );
  }

  // Images jointes (issue 800), synthèse comme mémo : une image écrite sans
  // identifiant est rapprochée du corps actuel, puis seules les pièces
  // jointes connues de la session restent des images ; les autres images
  // gardent leur texte alternatif seul, comme tout contenu généré. La
  // relecture passe par les mêmes fonctions (useProposalImageContext).
  const context = await imageContextFor(
    proposal.sessionId,
    target?.body ?? null,
  );
  const json = JSON.stringify(
    proposalDocument(
      proposalMarkdownToApply(proposal.proposedMarkdown, context),
      context,
    ),
  );
  if (proposal.kind === "memo_replace") {
    await updateSession(proposal.sessionId, { raw_md: json });
  } else {
    await updateEnhancedNoteContent(
      proposal.targetId,
      proposal.sessionId,
      json,
    );
  }
  await setProposalStatus(proposal.id, proposal.sessionId, "applied");
}

async function imageContextFor(
  sessionId: string,
  body: string | null,
): Promise<ProposalImageContext> {
  return { body, knownIds: await loadKnownAttachmentIds(sessionId, body) };
}

// Préfixe des contextes d'images, invalidé après une application ou un refus
// (proposal-review.ts).
const PROPOSAL_IMAGES_QUERY_KEY = "session-proposal-images";

/**
 * Contexte d'images de la relecture d'une proposition : corps du document
 * visé et identifiants connus, lus comme à l'application. Le document est
 * celui de la proposition enregistrée (`target_id`), comme à l'application :
 * un mémo dont l'identifiant n'est pas celui de la session (edit-memo
 * enregistre `rawNoteId`) est lu au même endroit. `sessionId` et `targetId`
 * ne servent que si la proposition n'est pas en base.
 *
 * `undefined` tant qu'il n'est pas chargé depuis l'ouverture de la relecture :
 * un contexte gardé en cache d'une relecture précédente (corps avant une
 * application, dossier sans la dernière capture) n'est jamais servi, la
 * relecture n'affiche pas de diff et « Appliquer » reste désactivé d'ici là.
 */
export function useProposalImageContext(
  target: { proposalId: string; sessionId: string; targetId: string } | null,
): ProposalImageContext | undefined {
  const proposalId = target?.proposalId ?? "";
  const sessionId = target?.sessionId ?? "";
  const targetId = target?.targetId ?? "";
  const { data, isFetchedAfterMount } = useQuery({
    queryKey: [PROPOSAL_IMAGES_QUERY_KEY, proposalId, sessionId, targetId],
    queryFn: async () => {
      const proposal = proposalId
        ? await loadSessionProposal(proposalId)
        : null;
      const document = proposal ?? { sessionId, targetId };
      return imageContextFor(
        document.sessionId,
        (await loadTarget(document))?.body ?? null,
      );
    },
    enabled: Boolean(sessionId),
    refetchOnWindowFocus: true,
  });
  return sessionId && isFetchedAfterMount ? data : undefined;
}

export async function declineSessionProposal(
  proposalId: string,
): Promise<void> {
  const proposal = await loadSessionProposal(proposalId);
  if (!proposal || proposal.status !== "pending") {
    return;
  }
  await setProposalStatus(proposal.id, proposal.sessionId, "declined");
}

async function setProposalStatus(
  proposalId: string,
  sessionId: string,
  status: "applied" | "declined",
): Promise<void> {
  await enqueueDatabaseWrite(`session:${sessionId}`, async () => {
    const result = await commands.setSessionProposalStatus({
      proposal_id: proposalId,
      status,
    });
    if (result.status === "error") throw new Error(result.error);
  });
}

// Document visé (synthèse, ou mémo dont l'identifiant est celui de la
// session) : date de modification et corps actuel.
async function loadTarget(proposal: {
  targetId: string;
  sessionId: string;
}): Promise<{ updatedAt: string | null; body: string | null } | null> {
  const rows = await liveQueryClient.execute<{
    updated_at: string;
    body?: string | null;
  }>(
    `
      SELECT updated_at, body
      FROM session_documents
      WHERE id = ?
        AND session_id = ?
        AND deleted_at IS NULL
      LIMIT 1
    `,
    [proposal.targetId || proposal.sessionId, proposal.sessionId],
  );
  const row = rows[0];
  return row
    ? { updatedAt: row.updated_at ?? null, body: row.body ?? null }
    : null;
}

function mapProposal(row: ProposalSqlRow): SessionProposalRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    kind: row.kind,
    targetId: row.target_id,
    baseUpdatedAt: row.base_updated_at,
    currentMarkdown: row.current_markdown,
    proposedMarkdown: row.proposed_markdown,
    status: row.status,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
