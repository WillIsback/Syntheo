import {
  type ChatTransport,
  convertToModelMessages,
  isStepCount,
  type LanguageModel,
  smoothStream,
  type Tool,
  ToolLoopAgent,
  type ToolSet,
  toUIMessageStream,
} from "ai";

import {
  type SessionContext,
  commands as templateCommands,
} from "@syntheo/plugin-template";

import type { ContextRef } from "../context/entities";
import {
  extractContextRefsFromMessages,
  getCurrentSessionIdFromMessages,
  orderPromptContextRefs,
} from "../context/refs";
import { CONTEXT_TEXT_FIELD } from "../tools/context-text";
import type { ChatToolContext } from "../tools/current-session";
import { FolderImageStore } from "../tools/folder-image-store";
import type { ChatScope, SyntheoUIMessage } from "../types";
import { attachFolderImages } from "./folder-images";
import {
  getMeetingIdsFromSearchOutput,
  hasContextText,
  isRecord,
  isToolOutputPart,
  MAX_TOOL_STEPS,
  MESSAGE_WINDOW_SIZE,
  MESSAGE_WINDOW_THRESHOLD,
  type ToolOutputPart,
} from "./helpers";

export type ResolvedChatContext =
  | { kind: "session"; context: SessionContext }
  | { kind: "text"; text: string };

/** Outils et consigne propres à une portée (le chat de l'éditeur d'automatisations). */
type ScopedChatConfig = { tools: ToolSet; systemPrompt: string };

/** Portée du fil : celle du dernier message de l'utilisateur. */
function getChatScopeFromMessages(messages: SyntheoUIMessage[]): ChatScope {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (message?.role === "user") {
      return message.metadata?.chatScope ?? "general";
    }
  }
  return "general";
}

export class CustomChatTransport implements ChatTransport<SyntheoUIMessage> {
  constructor(
    private readonly model: LanguageModel,
    private readonly tools: ToolSet,
    private readonly systemPrompt?: string,
    private readonly resolveContextRef?: (
      ref: ContextRef,
    ) => Promise<ResolvedChatContext | null>,
    private readonly scopedChats: Partial<
      Record<ChatScope, ScopedChatConfig>
    > = {},
  ) {}

  private async collectContexts(
    contextRefs: ContextRef[],
    resolve: (ref: ContextRef) => Promise<ResolvedChatContext | null>,
  ): Promise<{
    sessionContexts: SessionContext[];
    textContexts: string[];
  }> {
    const seen = new Set<string>();
    const uniqueRefs: ContextRef[] = [];
    for (const ref of contextRefs) {
      if (seen.has(ref.key)) continue;
      seen.add(ref.key);
      uniqueRefs.push(ref);
    }

    const contexts = await Promise.all(uniqueRefs.map((ref) => resolve(ref)));

    const sessionContexts: SessionContext[] = [];
    const textContexts: string[] = [];
    for (const context of contexts) {
      if (!context) continue;
      if (context.kind === "session") {
        sessionContexts.push(context.context);
      } else if (context.text.trim()) {
        textContexts.push(context.text.trim());
      }
    }

    return { sessionContexts, textContexts };
  }

  private async renderSessionContexts(
    sessionContexts: SessionContext[],
    currentSessionId?: string,
  ): Promise<string | null> {
    // Rendered by Rust-side template engine via Tauri plugin
    const rendered = await templateCommands.render({
      contextBlock: {
        contexts: sessionContexts,
        currentSessionId: currentSessionId ?? null,
      },
    });
    if (rendered.status === "ok" && rendered.data.trim()) {
      return rendered.data.trim();
    }
    return null;
  }

  private async renderContextBlock(
    contextRefs: ContextRef[],
    cache: Map<string, string | null>,
    currentSessionId?: string,
  ): Promise<string | null> {
    const resolve = this.resolveContextRef;
    if (!resolve || contextRefs.length === 0) {
      return null;
    }

    const cacheKey = JSON.stringify([contextRefs, currentSessionId ?? null]);
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey) ?? null;
    }

    const { sessionContexts, textContexts } = await this.collectContexts(
      contextRefs,
      resolve,
    );

    if (sessionContexts.length === 0 && textContexts.length === 0) {
      cache.set(cacheKey, null);
      return null;
    }

    const blocks: string[] = [];

    if (sessionContexts.length > 0) {
      const rendered = await this.renderSessionContexts(
        sessionContexts,
        currentSessionId,
      );
      if (rendered) {
        blocks.push(rendered);
      }
    }

    if (textContexts.length > 0) {
      blocks.push(textContexts.join("\n\n"));
    }

    const result = blocks.length > 0 ? blocks.join("\n\n") : null;
    cache.set(cacheKey, result);
    return result;
  }

  private async hydrateMeetingSearchOutput(
    output: unknown,
    cache: Map<string, string | null>,
  ): Promise<unknown> {
    const sessionIds = getMeetingIdsFromSearchOutput(output);
    if (sessionIds.length === 0) return output;

    const refs: ContextRef[] = sessionIds.map((sessionId) => ({
      kind: "session" as const,
      key: `session:search:${sessionId}`,
      source: "tool" as const,
      sessionId,
    }));

    const contextText = await this.renderContextBlock(refs, cache);
    if (!contextText) return output;

    return {
      ...(isRecord(output) ? output : {}),
      [CONTEXT_TEXT_FIELD]: contextText,
    };
  }

  private async expandSearchMeetingsOutput(
    part: ToolOutputPart,
    cache: Map<string, string | null>,
  ): Promise<ToolOutputPart> {
    if (hasContextText(part.output)) {
      return part;
    }

    const output = await this.hydrateMeetingSearchOutput(part.output, cache);
    if (output === part.output) return part;

    return {
      ...part,
      output,
    };
  }

  private buildHydratingToolSet(cache: Map<string, string | null>): ToolSet {
    const meetingSearchTool = this.tools.search_meetings;
    if (!meetingSearchTool || typeof meetingSearchTool !== "object") {
      return this.tools;
    }

    const execute = (
      meetingSearchTool as {
        execute?: (...args: unknown[]) => Promise<unknown>;
      }
    ).execute;
    if (typeof execute !== "function") {
      return this.tools;
    }

    return {
      ...this.tools,
      search_meetings: {
        ...meetingSearchTool,
        execute: async (...args: unknown[]) => {
          const output = await execute(...args);
          if (hasContextText(output)) {
            return output;
          }
          return this.hydrateMeetingSearchOutput(output, cache);
        },
      },
    };
  }

  sendMessages: ChatTransport<SyntheoUIMessage>["sendMessages"] = async (
    options,
  ) => {
    const cache = new Map<string, string | null>();
    // Une portée dédiée remplace les outils et la consigne du chat général :
    // le chat de l'éditeur d'automatisations n'a que ses propres outils.
    const scoped = this.scopedChats[getChatScopeFromMessages(options.messages)];
    const tools = scoped ? scoped.tools : this.buildHydratingToolSet(cache);
    const systemPrompt = scoped ? scoped.systemPrompt : this.systemPrompt;

    const currentSessionId = getCurrentSessionIdFromMessages(options.messages);
    const effectiveContextRefs = orderPromptContextRefs(
      extractContextRefsFromMessages(options.messages),
      currentSessionId,
    );
    const effectiveContextBlock = await this.renderContextBlock(
      effectiveContextRefs,
      cache,
      currentSessionId,
    );

    let lastUserMessageIndex = -1;
    for (let i = options.messages.length - 1; i >= 0; i -= 1) {
      if (options.messages[i]?.role === "user") {
        lastUserMessageIndex = i;
        break;
      }
    }

    const lastUserMessage =
      lastUserMessageIndex >= 0
        ? options.messages[lastUserMessageIndex]
        : undefined;
    // Dossiers des outils : ceux @-mentionnés dans le dernier message, à
    // défaut le dossier de la page d'où il a été envoyé (« Demander au
    // dossier », Ctrl+J), le même que le bloc « Folder context » (issue 805).
    const lastFolderRefs = (
      lastUserMessage?.metadata?.contextRefs ?? []
    ).filter((ref) => ref.kind === "folder");
    const manualFolderRefs = lastFolderRefs.filter(
      (ref) => ref.source === "manual",
    );
    const mentionedFolderPaths = [
      ...new Set(
        (manualFolderRefs.length > 0
          ? manualFolderRefs
          : lastFolderRefs.filter((ref) => ref.source === "auto-current")
        ).map((ref) => ref.folderId),
      ),
    ];

    // AI SDK 7 transmet à chaque outil son entrée de `toolsContext` : tous
    // les outils du tour reçoivent le même contexte (note courante, dossiers
    // mentionnés), lu par current-session.ts.
    // Magasin des images du dossier (issue 806) : un par tour, toujours
    // fourni, même quand le modèle ne lit pas les images (sans magasin,
    // l'outil ne dirait jamais que c'est le réglage qui bloque). Il disparaît
    // avec le tour : l'image n'est jamais renvoyée aux tours suivants.
    const folderImages = new FolderImageStore();
    const toolContext: ChatToolContext = {
      currentSessionId,
      mentionedFolderPaths,
      folderImages,
    };
    const agent = new ToolLoopAgent<
      never,
      Record<string, Tool<any, any, ChatToolContext>>
    >({
      model: this.model,
      instructions: systemPrompt,
      tools,
      toolsContext: Object.fromEntries(
        Object.keys(tools).map((name) => [name, toolContext]),
      ),
      stopWhen: isStepCount(MAX_TOOL_STEPS),
      // AI SDK 7 reconduit aux étapes suivantes les `messages` renvoyés ici :
      // on repart de l'historique complet pour garder, à chaque étape, la
      // même fenêtre qu'en AI SDK 6.
      prepareStep: ({ initialMessages, responseMessages, stepNumber }) => {
        const messages = [...initialMessages, ...responseMessages];
        const finalStep = stepNumber >= MAX_TOOL_STEPS - 1;
        const progressReport = finalStep
          ? {
              toolChoice: "none" as const,
              instructions: [
                systemPrompt,
                "This is the final step of this turn. Report verified results and failures. If work remains, explicitly say it is incomplete and offer to continue. Include the original selection/query or series ID, exact destination, completed counts, next unprocessed offset, and any listed but unprocessed IDs so the next turn can resume. Never claim all meetings were moved unless pagination and moves both completed.",
              ]
                .filter(Boolean)
                .join("\n\n"),
            }
          : {};

        // Fenêtre calculée sur les messages sans image : le dernier message
        // de l'utilisateur (la demande du tour) y reste toujours.
        let windowed = messages;
        if (messages.length > MESSAGE_WINDOW_THRESHOLD) {
          const lastUserIndex = messages
            .map((message) => message.role)
            .lastIndexOf("user");
          // Keep the request and completed batches throughout a multi-step action.
          const start =
            lastUserIndex < 0
              ? 0
              : Math.min(lastUserIndex, messages.length - MESSAGE_WINDOW_SIZE);
          windowed = messages.slice(start);
        }
        // Images du dossier lues pendant le tour, jointes au dernier message
        // de l'utilisateur (issue 806) ; reconstruites à chaque étape depuis
        // le magasin, donc jamais en double. Sans image, les formes restent
        // celles d'avant : `{}` (ou le bilan) sous le seuil, `{ messages }`
        // au-dessus.
        const withImages = attachFolderImages(windowed, folderImages);
        if (withImages !== messages) {
          return Promise.resolve({ ...progressReport, messages: withImages });
        }
        return Promise.resolve(progressReport);
      },
    });

    const messagesWithContext: SyntheoUIMessage[] = await Promise.all(
      options.messages.map(async (msg, index): Promise<SyntheoUIMessage> => {
        if (msg.role === "user") {
          if (
            !effectiveContextBlock ||
            lastUserMessageIndex === -1 ||
            index !== lastUserMessageIndex
          ) {
            return msg;
          }

          return {
            ...msg,
            parts: [
              {
                type: "text" as const,
                text: `${effectiveContextBlock}\n\n`,
              },
              ...msg.parts,
            ],
          };
        }

        if (msg.role === "assistant") {
          const expandedParts = await Promise.all(
            msg.parts.map((part) => {
              if (
                isToolOutputPart(part) &&
                (part.type === "tool-search_meetings" ||
                  part.type === "tool-search_sessions")
              ) {
                return this.expandSearchMeetingsOutput(part, cache);
              }
              return part;
            }),
          );
          return {
            ...msg,
            parts: expandedParts as SyntheoUIMessage["parts"],
          };
        }

        return msg;
      }),
    );

    const result = await agent.stream({
      messages: await convertToModelMessages(messagesWithContext, { tools }),
      abortSignal: options.abortSignal,
      // Word chunking emits tokens as they arrive. Line chunking holds the
      // whole reply until a newline, so short chat answers only appear at the end.
      experimental_transform: smoothStream({
        chunking: "word",
      }),
    });

    return toUIMessageStream({
      stream: result.stream,
      tools,
      originalMessages: options.messages,
      messageMetadata: ({ part }: { part: { type: string } }) => {
        if (part.type === "start") {
          return { createdAt: Date.now() };
        }
      },
      onError: (error: unknown) => {
        console.error(error);
        if (error instanceof Error) {
          return `${error.name}: ${error.message}`;
        }
        if (isRecord(error) && typeof error.message === "string") {
          return error.message;
        }
        try {
          return JSON.stringify(error);
        } catch {
          return String(error);
        }
      },
    });
  };

  reconnectToStream: ChatTransport<SyntheoUIMessage>["reconnectToStream"] =
    () => Promise.resolve(null);
}
