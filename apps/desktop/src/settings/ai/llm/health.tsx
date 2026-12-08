import { useQuery } from "@tanstack/react-query";
import { generateText } from "ai";
import { useEffect } from "react";

import { useLanguageModel } from "~/ai/hooks";

type LlmHealthStatus = {
  status: "pending" | "error" | "success" | null;
  // Explication donnée par le serveur, s'il en donne une.
  message?: string;
  // Heure de l'échec : la carte la compare à celle de la sonde (issue 908).
  failedAt?: number;
};

export function useConnectionHealth(): LlmHealthStatus {
  const model = useLanguageModel();

  const text = useQuery({
    enabled: !!model,
    queryKey: ["llm-health-check", model],
    staleTime: 0,
    retry: 5,
    retryDelay: 200,
    queryFn: async () => {
      const result = await generateText({
        model: model!,
        instructions:
          "If user says hi, respond with hello, without any other text.",
        prompt: "Hi",
      });
      return result;
    },
  });

  const { refetch } = text;
  useEffect(() => {
    if (model) {
      void refetch();
    }
  }, [model, refetch]);

  if (!model) {
    return { status: null };
  }

  if (text.status === "error") {
    return {
      status: "error",
      message: llmHealthErrorMessage(text.error),
      failedAt: text.errorUpdatedAt,
    };
  }

  return { status: text.status };
}

// Sans explication exploitable, aucun texte : la carte dit seulement que le
// modèle n'a pas répondu, jamais « Unknown error » (issue 908).
export function llmHealthErrorMessage(error: unknown): string | undefined {
  if (!error || typeof error !== "object") {
    return undefined;
  }

  const api = error as {
    message?: unknown;
    data?: unknown;
    responseBody?: unknown;
  };
  const fromPayload =
    apiErrorFromUnknown(api.data) ??
    (typeof api.responseBody === "string"
      ? (apiErrorFromUnknown(tryJson(api.responseBody)) ??
        firstUsefulLine(api.responseBody))
      : undefined);
  if (fromPayload) {
    return fromPayload;
  }
  if (typeof api.message === "string" && api.message.trim()) {
    return firstUsefulLine(api.message) || undefined;
  }

  return undefined;
}

function apiErrorFromUnknown(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  if (typeof record.message === "string" && record.message.trim()) {
    return firstUsefulLine(record.message);
  }
  if (typeof record.detail === "string" && record.detail.trim()) {
    return firstUsefulLine(record.detail);
  }

  const nested = record.error;
  if (typeof nested === "string" && nested.trim()) {
    return firstUsefulLine(nested);
  }
  if (nested && typeof nested === "object") {
    const nestedRecord = nested as Record<string, unknown>;
    if (
      typeof nestedRecord.message === "string" &&
      nestedRecord.message.trim()
    ) {
      return firstUsefulLine(nestedRecord.message);
    }
  }

  return undefined;
}

function tryJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function firstUsefulLine(value: string): string {
  const line =
    value
      .split("\n")
      .map((part) => part.trim())
      .find((part) => part.length > 0) ?? value.trim();
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}
