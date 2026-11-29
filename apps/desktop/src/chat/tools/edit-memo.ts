import { tool } from "ai";
import { z } from "zod";

import { resolveCurrentSessionId } from "./current-session";
import type { ToolDependencies } from "./types";

import { usePendingEditStore } from "~/chat/tools/pending-edit-store";
import { loadSessionContentSnapshot } from "~/session/content-queries";
import {
  applySessionProposal,
  declineSessionProposal,
  persistChatSessionProposal,
} from "~/session/queries";
import { summaryBodyToMarkdown } from "~/session/summary-markdown";

export const buildEditMemoTool = (
  deps: Pick<ToolDependencies, "getSessionId" | "openEditTab">,
) =>
  tool({
    description:
      "Propose a complete replacement for a session memo and open a diff review where the user can apply or cancel it. Use this to create or revise meeting preparation, agendas, talking points, and notes before or during a meeting. Preserve relevant existing memo content in the replacement markdown. To keep an image, copy its image line unchanged; remove the line to delete the image; never invent an image address.",
    inputSchema: z.object({
      sessionId: z
        .string()
        .optional()
        .describe(
          "Session ID of the note to edit. Omit to edit the current note (the one marked as current in context). Pass another note's Session ID only when the user asks to edit that note.",
        ),
      content: z
        .string()
        .describe("The complete replacement memo in markdown format"),
    }),
    execute: async (
      params: { sessionId?: string; content: string },
      options,
    ) => {
      const { toolCallId } = options;
      const sessionId =
        params.sessionId ?? resolveCurrentSessionId(deps, options);

      if (!sessionId) {
        return {
          status: "error",
          code: "no_session",
          message:
            "No active session selected. Provide sessionId explicitly when calling edit_memo.",
        };
      }

      const snapshot = await loadSessionContentSnapshot(sessionId);
      if (!snapshot) {
        return { status: "error", message: "Session not found." };
      }

      // Une image jointe garde son adresse `attachment://`, comme dans le
      // contexte du chat et la relecture d'une synthèse (issue 800).
      const currentContent =
        summaryBodyToMarkdown(snapshot.rawContent, snapshot.rawContentFormat) ||
        snapshot.rawMarkdown;

      try {
        await persistChatSessionProposal({
          id: toolCallId,
          sessionId,
          kind: "memo_replace",
          targetId: snapshot.rawNoteId || sessionId,
          currentMarkdown: currentContent,
          proposedMarkdown: params.content,
        });
      } catch {
        return {
          status: "error",
          message: "Failed to save the proposed memo edit.",
        };
      }

      const approved = await new Promise<boolean>((resolve) => {
        usePendingEditStore.getState().addEdit({
          requestId: toolCallId,
          sessionId,
          target: { kind: "memo" },
          currentContent,
          proposedContent: params.content,
          source: "chat",
          resolve,
        });
        deps.openEditTab(toolCallId);
      });

      if (!approved) {
        await declineSessionProposal(toolCallId);
        return { status: "declined" };
      }

      try {
        await applySessionProposal(toolCallId);
      } catch {
        return {
          status: "error",
          message: "Failed to apply the memo edit.",
        };
      }

      return { status: "applied" };
    },
  });
