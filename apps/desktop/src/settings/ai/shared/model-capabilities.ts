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
