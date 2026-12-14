import type { LanguageModel, TextStreamPart } from "ai";

import type {
  EnhanceSystem,
  EnhanceUser,
  TitleSystem,
  TitleUser,
  SummaryLengthPolicy,
} from "@syntheo/plugin-template";

import type { EnhanceImageContext } from "./enhance-images";
import { enhanceSuccess, runEnhanceSuccess } from "./enhance-success";
import { enhanceTransform } from "./enhance-transform";
import { enhanceWorkflow } from "./enhance-workflow";
import { titleSuccess } from "./title-success";
import { titleTransform } from "./title-transform";
import { titleWorkflow } from "./title-workflow";

import type { NoteSketch } from "~/drawing/summary/note-sketches";
import type { SettingValues } from "~/settings/schema";
import { StreamTransform } from "~/store/zustand/ai-task/shared/transform_infra";
import type { TaskState, TaskStepInfo } from "~/store/zustand/ai-task/tasks";

export type TaskType = "enhance" | "title";

export interface TaskArgsMap {
  enhance: {
    sessionId: string;
    enhancedNoteId: string;
    templateId?: string;
    pendingAutoEnhance?: {
      generation: string;
      expectedBody: string;
      expectedContentFormat: string;
    };
  };
  title: {
    sessionId: string;
    enhancedNote?: string;
    skipPersist?: boolean;
  };
}

export interface TaskArgsMapTransformed {
  enhance: EnhanceSystem &
    EnhanceUser & {
      imageContext: EnhanceImageContext[];
      // Identifiants des images que la synthèse doit contenir, dans l'ordre
      // de la note (issue 804) : celles qu'elle ne replace pas sont ajoutées
      // à sa fin. Jamais envoyés au fournisseur. Absent : ceux d'imageContext.
      noteImageIds?: string[];
      // La seule image que la requête désigne par « [Image] », sans numéro
      // (QA 0.10.0-19) : un « [Image] » unique de la réponse la désigne.
      soleUnnumberedId?: string;
      // Croquis de la note à mettre au propre (issue 758), avec leur scène.
      // Jamais envoyés tels quels au fournisseur.
      sketches?: NoteSketch[];
      // Note donnée à la mise au propre (QA 0.10.0-16) : chaque croquis y est
      // décrit, sans le repère « même croquis » de la synthèse. Absente :
      // postMeetingMemo.
      sketchNote?: string;
      // Séance de la synthèse : les passes y enregistrent leurs schémas.
      sessionId?: string;
      lengthPolicy: SummaryLengthPolicy | null;
      dictionaryTerms: string[];
      // Empreinte de la note brute lue au départ (issue 415).
      sourceNoteFingerprint?: string;
    };
  title: TitleSystem & TitleUser & { dictionaryTerms: string[] };
}

export type TaskId<T extends TaskType = TaskType> = `${string}-${T}`;

export function createTaskId<T extends TaskType>(
  entityId: string,
  taskType: T,
): TaskId<T> {
  return `${entityId}-${taskType}` as TaskId<T>;
}

export interface TaskConfig<T extends TaskType = TaskType> {
  transformArgs: (
    args: TaskArgsMap[T],
    settingsValues: SettingValues,
  ) => Promise<TaskArgsMapTransformed[T]>;
  executeWorkflow: (params: {
    model: LanguageModel;
    args: TaskArgsMapTransformed[T];
    onProgress: (step: TaskStepInfo<T>) => void;
    signal: AbortSignal;
  }) => AsyncIterable<TextStreamPart<any>>;
  transforms?: StreamTransform[];
  // Durée maximale de la tâche entière (préparation, flux, onSuccess) : passé
  // ce délai, elle échoue au lieu de rester « en cours ».
  maxDurationMs?: number;
  onSuccess?: (params: {
    taskId: TaskId<T>;
    text: string;
    model: LanguageModel;
    args: TaskArgsMap[T];
    transformedArgs: TaskArgsMapTransformed[T];
    signal: AbortSignal;
    startTask: <K extends TaskType>(
      taskId: TaskId<K>,
      config: {
        model: LanguageModel;
        taskType: K;
        args: TaskArgsMap[K];
        onComplete?: (text: string) => void;
      },
    ) => Promise<void>;
    getTaskState: <K extends TaskType>(
      taskId: TaskId<K>,
    ) => TaskState<K> | undefined;
  }) => Promise<void> | void;
}

type TaskConfigMap = {
  [K in TaskType]: TaskConfig<K>;
};

const onEnhanceSuccess: NonNullable<
  TaskConfig<"enhance">["onSuccess"]
> = async (params) => {
  await runEnhanceSuccess({
    ...params,
  });
};

export const TASK_CONFIGS: TaskConfigMap = {
  enhance: {
    ...enhanceWorkflow,
    ...enhanceTransform,
    ...enhanceSuccess,
    onSuccess: onEnhanceSuccess,
  },
  title: {
    ...titleWorkflow,
    ...titleTransform,
    ...titleSuccess,
  },
};
