import {
  type FilePart,
  type LanguageModel,
  smoothStream,
  streamText,
  type TextPart,
} from "ai";

import { commands as templateCommands } from "@syntheo/plugin-template";

import type { TaskArgsMapTransformed, TaskConfig } from ".";
import type { EnhanceImageContext } from "./enhance-images";
import { createEnhanceValidator } from "./enhance-validator";
import { appendPreferredNamesGuidance } from "./preferred-names";

import { SKETCH_CONTEXT_NOTE } from "~/drawing/summary/note-sketches";
import { startSketchCleanups } from "~/drawing/summary/sketch-cleanups";
import {
  formatSummaryDetailGuidance,
  formatSummaryLengthGuidance,
} from "~/services/enhancer/summary-length";
import { normalizeBulletPoints } from "~/store/zustand/ai-task/shared/transform_impl";
import { withEarlyValidationRetry } from "~/store/zustand/ai-task/shared/validate";
import { assertCanonicalTemplateSections } from "~/templates/codec";

const AI_GENERATION_MAX_RETRIES = 4;
// Issue 804 : le repère recopié seul sur sa ligne redevient l'image dans la
// synthèse enregistrée (~/session/summary-image-markers.ts).
const IMAGE_CONTEXT_NOTE =
  "Attached note images are included as visual context, in order: [Image N] in the notes marks where image N appears. Use visible text, diagrams, screenshots, and other image content when it materially improves the summary. To show image N in the summary, write its [Image N] marker alone on its own line, with a blank line before and after, where the image belongs; it is replaced by the image. Never write an image link, an image path, or Markdown image syntax, and never write a marker number that is not in the notes.";

export const enhanceWorkflow: Pick<
  TaskConfig<"enhance">,
  "executeWorkflow" | "transforms"
> = {
  executeWorkflow,
  transforms: [
    normalizeBulletPoints(),
    smoothStream({ delayInMs: 250, chunking: "line" }),
  ],
};

async function* executeWorkflow(params: {
  model: LanguageModel;
  args: TaskArgsMapTransformed["enhance"];
  onProgress: (step: any) => void;
  signal: AbortSignal;
}) {
  const { model, args, onProgress, signal } = params;

  // Issue 758 : une passe « mise au propre » par croquis, en même temps que
  // la synthèse ; ses résultats sont posés après l'enregistrement.
  if (args.sessionId) {
    startSketchCleanups({ sessionId: args.sessionId, model, args, signal });
  }

  const system = await getSystemPrompt(args);
  const prompt = withLengthGuidance(
    withImageContextNote(
      await getUserPrompt(args),
      args.imageContext.length,
      Boolean(args.sketches?.length),
    ),
    args.lengthPolicy,
    args.template?.sections.length ?? 0,
    Boolean(args.formatOverride.trim()),
  );

  yield* generateSummary({
    model,
    args,
    system,
    prompt,
    onProgress,
    signal,
  });
}

async function getSystemPrompt(args: TaskArgsMapTransformed["enhance"]) {
  const result = await templateCommands.render({
    enhanceSystem: {
      language: args.language,
      formatOverride: args.formatOverride,
    },
  });

  if (result.status === "error") {
    throw new Error(result.error);
  }

  const detailGuidance = formatSummaryDetailGuidance(
    Boolean(args.template?.sections.length),
  );

  return `${result.data}

# Summary Mode

${detailGuidance}`;
}

async function getUserPrompt(args: TaskArgsMapTransformed["enhance"]) {
  const {
    session,
    participants,
    template: rawTemplate,
    transcripts,
    preMeetingMemo,
    postMeetingMemo,
  } = args;
  const template = rawTemplate
    ? {
        ...rawTemplate,
        sections: assertCanonicalTemplateSections(
          rawTemplate.sections,
          "enhance render template.sections",
        ),
      }
    : null;

  const result = await templateCommands.render({
    enhanceUser: {
      session,
      participants,
      template,
      transcripts,
      preMeetingMemo,
      postMeetingMemo,
    },
  });

  if (result.status === "error") {
    throw new Error(result.error);
  }

  // Dictionnaire dans le prompt utilisateur, en liste délimitée (issue 643).
  return appendPreferredNamesGuidance(result.data, args.dictionaryTerms);
}

async function* generateSummary(params: {
  model: LanguageModel;
  args: TaskArgsMapTransformed["enhance"];
  system: string;
  prompt: string;
  onProgress: (step: any) => void;
  signal: AbortSignal;
}) {
  const { model, args, system, prompt, onProgress, signal } = params;

  onProgress({ type: "generating" });

  const validator = createEnhanceValidator(args.template, {
    overrideTemplateFormatting: Boolean(args.formatOverride.trim()),
  });

  yield* withEarlyValidationRetry(
    (retrySignal, { previousFeedback }) => {
      let enhancedPrompt = prompt;

      if (previousFeedback) {
        enhancedPrompt = `${prompt}

IMPORTANT: Previous attempt failed. ${previousFeedback}`;
      }

      const combinedController = new AbortController();

      const abortFromOuter = () => combinedController.abort();
      const abortFromRetry = () => combinedController.abort();

      signal.addEventListener("abort", abortFromOuter);
      retrySignal.addEventListener("abort", abortFromRetry);

      const result = streamText({
        model,
        instructions: system,
        ...createPromptInput(enhancedPrompt, args.imageContext),
        abortSignal: combinedController.signal,
        maxRetries: AI_GENERATION_MAX_RETRIES,
      });
      return withCleanup(result.stream, () => {
        signal.removeEventListener("abort", abortFromOuter);
        retrySignal.removeEventListener("abort", abortFromRetry);
      });
    },
    validator,
    {
      minChar: 10,
      maxChar: 30,
      maxRetries: 2,
      onRetry: (attempt, feedback) => {
        // Issue 779 : chaque nouvel essai envoie une seconde requête au
        // serveur LLM ; le journal en garde la raison.
        console.warn("[enhance] early validation failed, retrying", {
          attempt,
          feedback,
        });
        onProgress({ type: "retrying", attempt, reason: feedback });
      },
      onRetrySuccess: () => {
        onProgress({ type: "generating" });
      },
      onGiveUp: () => {
        onProgress({ type: "generating" });
      },
    },
  );
}

async function* withCleanup<T>(
  stream: AsyncIterable<T>,
  cleanup: () => void,
): AsyncIterable<T> {
  try {
    yield* stream;
  } finally {
    cleanup();
  }
}

function withImageContextNote(
  prompt: string,
  imageCount: number,
  hasSketches: boolean,
): string {
  if (imageCount === 0) {
    return prompt;
  }

  // Issue 757 : la consigne des croquis seulement s'il y en a un, et
  // seulement avec des repères numérotés à recopier.
  return `${prompt}

${hasSketches ? `${IMAGE_CONTEXT_NOTE} ${SKETCH_CONTEXT_NOTE}` : IMAGE_CONTEXT_NOTE}`;
}

function withLengthGuidance(
  prompt: string,
  lengthPolicy: TaskArgsMapTransformed["enhance"]["lengthPolicy"],
  templateSectionCount: number,
  customFormat: boolean,
): string {
  const hasTemplateSections = templateSectionCount > 0;
  const guidance = formatSummaryLengthGuidance(lengthPolicy, {
    customFormat,
    hasTemplateSections,
  });
  if (!guidance) return prompt;

  return `${prompt}

${guidance}`;
}

function createPromptInput(
  prompt: string,
  imageContext: EnhanceImageContext[],
):
  | { prompt: string }
  | {
      messages: Array<{ role: "user"; content: Array<TextPart | FilePart> }>;
    } {
  if (imageContext.length === 0) {
    return { prompt };
  }

  return {
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: prompt },
          ...imageContext.map(
            // AI SDK 7 : la partie `image` est dépréciée au profit d'un
            // fichier au type MIME image.
            (image): FilePart => ({
              type: "file",
              data: image.base64,
              mediaType: image.mimeType,
            }),
          ),
        ],
      },
    ],
  };
}
