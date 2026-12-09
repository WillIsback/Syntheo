// Ce que le serveur déclare d'un modèle (`capability` ou `type`, valeur
// exacte, en minuscules). Une déclaration passe avant le filtre par nom.
const DECLARED_TRANSCRIPTION = new Set([
  "transcription",
  "automatic-speech-recognition",
  "speech-to-text",
  "asr",
  "audio-transcription",
]);
const DECLARED_NOT_WRITING = new Set([
  "embedding",
  "embeddings",
  "text-embeddings-inference",
  "feature-extraction",
  "sentence-similarity",
  "rerank",
  "reranker",
  "reranking",
  "text-classification",
  "moderation",
  "text-to-speech",
  "tts",
  "diarization",
  "image-generation",
  "text-to-image",
]);
const DECLARED_WRITING = new Set([
  "llm",
  "vlm",
  "chat",
  "completion",
  "completions",
  "text-generation",
  "image-text-to-text",
  "conversational",
]);
// Sans déclaration : un mot borné du nom dit que le modèle ne rédige pas.
const NOT_WRITING_NAME_RE =
  /(?:^|[^a-z0-9])(?:asr|whisper|stt|tts|embed|embeds|embedding|embeddings|rerank|reranker|reranking|ocr|guard|moderation)(?:$|[^a-z0-9])/i;

const TEXT_ONLY_MODEL_RE =
  /(?:^|[/:\-.])(?:gpt-3\.5|claude-2|claude-instant|davinci|babbage|curie|ada|dall-e|sora|gpt-image|image-generation|embed|embedding|whisper|tts|transcribe|moderation|realtime|computer)(?:$|[/:\-.])/i;

const IMAGE_INPUT_MODEL_RE =
  /(?:gpt-4o|gpt-4\.1|gpt-5|chat-latest|claude-3|claude-sonnet|claude-opus|claude-haiku|claude-fable|claude-mythos|gemini|grok-4|kimi-k3|glm-5\.3-flash|pixtral|vision|vl|llava|llama-3\.2-vision|llama3\.2-vision|moondream|minicpm-v|internvl|qwen(?:2|2\.5|3)?-vl|gemma-3|gemma3)/i;

export function modelSupportsImageInput(
  providerId: string | undefined,
  modelId: string | undefined,
): boolean {
  if (!providerId || !modelId) {
    return false;
  }

  if (TEXT_ONLY_MODEL_RE.test(modelId)) {
    return false;
  }

  if (IMAGE_INPUT_MODEL_RE.test(modelId)) {
    return true;
  }

  return false;
}

// Une entrée de `/models` telle que le serveur l'annonce. `capability` et
// `type` disent à quoi sert le modèle quand le serveur le précise (passerelle,
// NeMo-Speech.cpp, vLLM…).
export type ListedModel = {
  id: string;
  type?: string;
  capability?: string;
  ownedBy?: string;
};

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Une entrée brute de `/models` ; `type` reprend `type`, sinon `task`. Seules les chaînes non vides sont gardées. `null` sans `id`. */
export function toListedModel(raw: unknown): ListedModel | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = nonEmptyString(record.id);
  if (!id) return null;
  const type = nonEmptyString(record.type) ?? nonEmptyString(record.task);
  const capability = nonEmptyString(record.capability);
  const ownedBy = nonEmptyString(record.owned_by);
  return {
    id,
    ...(type ? { type } : {}),
    ...(capability ? { capability } : {}),
    ...(ownedBy ? { ownedBy } : {}),
  };
}

export type ExcludedModel = {
  id: string;
  reason:
    | "declared_not_writing"
    | "name_not_writing"
    | "declared_transcription";
};

type Declared = "transcription" | "not_writing" | "writing";

function declaredUse(value: string | undefined): Declared | undefined {
  if (!value) return undefined;
  const normalized = value.toLowerCase();
  if (DECLARED_TRANSCRIPTION.has(normalized)) return "transcription";
  if (DECLARED_NOT_WRITING.has(normalized)) return "not_writing";
  if (DECLARED_WRITING.has(normalized)) return "writing";
  return undefined;
}

function declaredUseOf(entry: ListedModel): Declared | undefined {
  return declaredUse(entry.capability) ?? declaredUse(entry.type);
}

/** Sépare les modèles utilisables des autres, dans l'ordre des entrées. Synthèse : écarte ce que le serveur déclare ne pas rédiger, puis, sans déclaration, d'après le nom. Transcription : si le serveur déclare des modèles de transcription, seuls ceux-là restent. */
export function classifyModels(
  entries: ListedModel[],
  kind: "stt" | "llm",
): { usable: string[]; excluded: ExcludedModel[] } {
  const usable: string[] = [];
  const excluded: ExcludedModel[] = [];

  if (kind === "stt") {
    const declared = entries.some(
      (entry) => declaredUseOf(entry) === "transcription",
    );
    for (const entry of entries) {
      if (!declared || declaredUseOf(entry) === "transcription") {
        usable.push(entry.id);
      } else {
        excluded.push({ id: entry.id, reason: "declared_not_writing" });
      }
    }
    return { usable, excluded };
  }

  for (const entry of entries) {
    const declared = declaredUseOf(entry);
    if (declared === "transcription") {
      excluded.push({ id: entry.id, reason: "declared_transcription" });
    } else if (declared === "not_writing") {
      excluded.push({ id: entry.id, reason: "declared_not_writing" });
    } else if (declared !== "writing" && NOT_WRITING_NAME_RE.test(entry.id)) {
      excluded.push({ id: entry.id, reason: "name_not_writing" });
    } else {
      usable.push(entry.id);
    }
  }
  return { usable, excluded };
}

/** Vrai si le serveur déclare lui-même (capability ou type) que ce modèle ne rédige pas. */
export function isDeclaredNotWriting(reason: ExcludedModel["reason"]): boolean {
  return reason !== "name_not_writing";
}
