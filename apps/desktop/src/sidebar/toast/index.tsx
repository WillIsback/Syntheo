import { useLingui } from "@lingui/react";
import { useCallback, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";

import {
  toast as notificationToast,
  TOAST_DURATIONS,
} from "@syntheo/ui/components/ui/toast";
import { useMountEffect } from "@syntheo/ui/hooks/use-mount-effect";

import {
  createDevtoolsToastPreview,
  createToastRegistry,
  getToastToShow,
} from "./registry";
import type { ToastType } from "./types";
import { createUpdateToast } from "./update-toast";
import { useDismissedToasts } from "./useDismissedToasts";

import {
  isLLMKeyMissing,
  useLLMConnectionStatus,
} from "~/ai/hooks/useLLMConnection";
import {
  openUpdateSettings,
  useStartupUpdateCheck,
  useTrayUpdateCheck,
} from "~/services/updater/startup";
import { useUpdater } from "~/services/updater/store";
import { createKeyExpiryToast } from "~/settings/ai/key-renewal/expiry-toast";
import { useKeyRenewal } from "~/settings/ai/key-renewal/store";
import { openServerWizard } from "~/settings/ai/wizard/open";
import { useIntelligenceDisabled } from "~/settings/managed";
import { requestSettingFocus } from "~/settings/setting-focus";
import { useConfigValues } from "~/shared/config";
import { useLatestRef } from "~/shared/hooks/useLatestRef";
import { useDevtoolsToastPreview } from "~/store/zustand/devtools-toast-preview";
import { useTabs } from "~/store/zustand/tabs";
import { useUsableTranscription } from "~/stt/usable-transcription";

const enterSttKey = () => openServerWizard("stt", { step: "key" });
const enterLlmKey = () => openServerWizard("llm", { step: "key" });

export function ToastNotifications() {
  const { dismissToast, isDismissed } = useDismissedToasts();
  const [sessionDismissedToastIds, setSessionDismissedToastIds] = useState(
    () => new Set<string>(),
  );
  const shouldShowToast = useShouldShowToast();
  useStartupUpdateCheck();
  useTrayUpdateCheck();
  const { i18n } = useLingui();
  const updateState = useUpdater(
    useShallow((state) => ({
      phase: state.phase,
      version: state.update?.version ?? null,
      installable: state.update?.installable ?? false,
      progress: state.progress,
      blocker: state.blocker,
      error: state.error,
      failedStep: state.failedStep,
    })),
  );
  // Issue 906 : le bouton du toast fait toute la mise à jour.
  const updateToast = useMemo(
    () =>
      createUpdateToast(
        updateState,
        {
          onUpdate: () => useUpdater.getState().updateNow(),
          onRestart: () => useUpdater.getState().install(),
          onOpenUpdate: openUpdateSettings,
          onRetry: () => useUpdater.getState().retry(),
        },
        i18n.locale,
      ),
    [updateState, i18n.locale],
  );

  const { current_llm_provider, current_llm_model } = useConfigValues([
    "current_llm_provider",
    "current_llm_model",
  ] as const);
  const hasLLMConfigured = !!(current_llm_provider && current_llm_model);
  const llmManagedOff = useIntelligenceDisabled().blocked;
  // Le toast ne demande un fournisseur que s'il n'y a aucune source : « Sur
  // ce poste » choisi mais pas prêt a son statut rouge, et ajouter un serveur
  // n'y changerait rien (l'écoute ne repasse pas par lui).
  const transcription = useUsableTranscription();
  const hasSttConfigured = !transcription.needsProvider;
  const onDeviceNotReady = transcription.onDeviceNotReady;
  const onDeviceModelsUpdate = transcription.onDeviceModelsUpdate;
  // Serveur sans clé que la sonde voit refuser (issues 943 et 949).
  const sttKeyMissing = transcription.serverKeyMissing;
  const llmKeyMissing = isLLMKeyMissing(useLLMConnectionStatus());

  const currentTab = useTabs((state) => state.currentTab);
  // L'accueil principal (onglet vide) a son propre bandeau (story 7).
  const isHomeTabActive = currentTab?.type === "empty";
  const devtoolsPreview = useDevtoolsToastPreview((state) => state.preview);
  const clearDevtoolsPreview = useDevtoolsToastPreview(
    (state) => state.clearPreview,
  );
  const isAiTranscriptionTabActive =
    currentTab?.type === "settings" &&
    currentTab.state?.tab === "transcription";
  const isAiIntelligenceTabActive =
    currentTab?.type === "settings" && currentTab.state?.tab === "intelligence";
  const openNew = useTabs((state) => state.openNew);
  const updateSettingsTabState = useTabs(
    (state) => state.updateSettingsTabState,
  );

  const openAiTab = useCallback(
    (tab: "intelligence" | "transcription") => {
      if (currentTab?.type === "settings") {
        updateSettingsTabState(currentTab, { tab });
      } else {
        openNew({ type: "settings", state: { tab } });
      }
    },
    [currentTab, openNew, updateSettingsTabState],
  );

  const handleOpenLLMSettings = useCallback(() => {
    openAiTab("intelligence");
  }, [openAiTab]);

  const handleOpenSTTSettings = useCallback(() => {
    openAiTab("transcription");
  }, [openAiTab]);

  // Issue 763 : arrive sur « Mettre à jour les modèles » de la carte.
  const handleUpdateOnDeviceModels = useCallback(() => {
    requestSettingFocus("stt-on-device-module");
    openAiTab("transcription");
  }, [openAiTab]);

  // Issue 920 : renouvellement de la clé d'un serveur en échec répété.
  const expiringKey = useKeyRenewal((state) => state.expiring);
  const keyExpiryToast = useMemo(
    () =>
      createKeyExpiryToast(expiringKey, i18n.locale, {
        onOpen: (type) =>
          type === "llm" ? handleOpenLLMSettings() : handleOpenSTTSettings(),
      }),
    [expiringKey, i18n.locale, handleOpenLLMSettings, handleOpenSTTSettings],
  );

  // Les textes du registre sont traduits à sa création : la langue active
  // fait partie des dépendances, sinon un toast affiché garde l'ancienne
  // langue jusqu'au changement de page (issue 960).
  const registry = useMemo(
    () =>
      createToastRegistry({
        updateToast,
        keyExpiryToast,
        hasLLMConfigured,
        llmManagedOff,
        hasSttConfigured,
        onDeviceNotReady,
        onDeviceModelsUpdate,
        onUpdateOnDeviceModels: handleUpdateOnDeviceModels,
        sttKeyMissing,
        llmKeyMissing,
        onEnterSttKey: enterSttKey,
        onEnterLlmKey: enterLlmKey,
        isAiTranscriptionTabActive,
        isAiIntelligenceTabActive,
        isHomeTabActive,
        onOpenLLMSettings: handleOpenLLMSettings,
        onOpenSTTSettings: handleOpenSTTSettings,
      }),
    [
      updateToast,
      keyExpiryToast,
      hasLLMConfigured,
      llmManagedOff,
      hasSttConfigured,
      onDeviceNotReady,
      onDeviceModelsUpdate,
      handleUpdateOnDeviceModels,
      sttKeyMissing,
      llmKeyMissing,
      isAiTranscriptionTabActive,
      isAiIntelligenceTabActive,
      isHomeTabActive,
      handleOpenLLMSettings,
      handleOpenSTTSettings,
      i18n.locale,
    ],
  );

  const isToastDismissed = useCallback(
    (toast: ToastType) => {
      if (toast.lifecycle.type === "condition-bound") {
        return false;
      }

      const dismissalId = toast.lifecycle.dismissalId ?? toast.id;
      if (toast.lifecycle.dismissal === "permanent") {
        return isDismissed(dismissalId);
      }
      if (sessionDismissedToastIds.has(dismissalId)) {
        return true;
      }
      return (
        toast.lifecycle.dismissal === "day" &&
        hasActiveDayToastSnooze(dismissalId)
      );
    },
    [isDismissed, sessionDismissedToastIds],
  );

  const currentToast = useMemo(
    () => getToastToShow(registry, isToastDismissed),
    [registry, isToastDismissed],
  );
  const devtoolsToast = useMemo(
    () =>
      devtoolsPreview
        ? createDevtoolsToastPreview({
            preview: devtoolsPreview.type,
            onOpenLLMSettings: handleOpenLLMSettings,
            onOpenSTTSettings: handleOpenSTTSettings,
          })
        : null,
    [
      devtoolsPreview,
      handleOpenLLMSettings,
      handleOpenSTTSettings,
      i18n.locale,
    ],
  );

  const displayToast = devtoolsToast ?? currentToast;

  const handleDismiss = useCallback(() => {
    if (devtoolsToast) {
      clearDevtoolsPreview();
      return;
    }

    if (currentToast) {
      if (currentToast.lifecycle.type === "condition-bound") {
        return;
      }

      const dismissalId = currentToast.lifecycle.dismissalId ?? currentToast.id;
      if (currentToast.lifecycle.dismissal === "permanent") {
        dismissToast(dismissalId);
        return;
      }
      if (currentToast.lifecycle.dismissal === "day") {
        saveDayToastSnooze(dismissalId);
        return;
      }
      setSessionDismissedToastIds((current) =>
        new Set(current).add(dismissalId),
      );
    }
  }, [clearDevtoolsPreview, currentToast, devtoolsToast, dismissToast]);

  if (!shouldShowToast || !displayToast) {
    return null;
  }

  const previewKey =
    devtoolsPreview && devtoolsToast
      ? `${devtoolsToast.id}:${devtoolsPreview.key}`
      : displayToast.id;

  return (
    <NotificationToast
      key={previewKey}
      toast={displayToast}
      onDismiss={
        displayToast.lifecycle.type === "persistent" ? handleDismiss : undefined
      }
    />
  );
}

function toastPresentation(toast: ToastType) {
  const description =
    typeof toast.description === "string" ? toast.description : toast.id;
  return [
    toast.id,
    description,
    toast.detail ?? "",
    toast.variant ?? "default",
    toast.loading ? "loading" : "idle",
    toast.primaryAction?.label ?? "",
  ].join(":");
}

function showNotification(
  toast: ToastType,
  toastRef: { current: ToastType },
  onDismissRef: { current?: () => void },
  dismissal: { persist: boolean },
) {
  const dismissible = toast.lifecycle.type === "persistent";
  const options = {
    id: toast.id,
    description: toast.detail,
    duration: toast.variant === "error" ? TOAST_DURATIONS.error : Infinity,
    closeButton: dismissible,
    dismissible,
    icon: toast.icon,
    action: toast.primaryAction
      ? {
          label: toast.primaryAction.label,
          onClick: () => {
            dismissal.persist = false;
            void toastRef.current.primaryAction?.onClick();
          },
        }
      : undefined,
    onDismiss: () => {
      if (dismissal.persist) {
        onDismissRef.current?.();
      }
    },
  };

  if (toast.loading) {
    notificationToast.loading(toast.description, options);
  } else if (toast.variant === "error") {
    notificationToast.error(toast.description, options);
  } else if (toast.variant === "warning") {
    notificationToast.warning(toast.description, options);
  } else {
    notificationToast.message(toast.description, options);
  }
}

function NotificationToast({
  toast,
  onDismiss,
}: {
  toast: ToastType;
  onDismiss?: () => void;
}) {
  const toastRef = useLatestRef(toast);
  const onDismissRef = useLatestRef(onDismiss);
  const dismissalRef = useRef({ persist: true });
  const shownPresentationRef = useRef<string | null>(null);
  const presentation = toastPresentation(toast);

  if (
    shownPresentationRef.current !== null &&
    shownPresentationRef.current !== presentation
  ) {
    shownPresentationRef.current = presentation;
    showNotification(toast, toastRef, onDismissRef, dismissalRef.current);
  }

  useMountEffect(() => {
    dismissalRef.current.persist = true;
    shownPresentationRef.current = toastPresentation(toast);
    showNotification(toast, toastRef, onDismissRef, dismissalRef.current);

    return () => {
      dismissalRef.current.persist = false;
      notificationToast.dismiss(toast.id);
    };
  });

  return null;
}

const DAY_TOAST_SNOOZE_MS = 24 * 60 * 60 * 1_000;
const DAY_TOAST_SNOOZE_KEY_PREFIX = "syntheo:toast:snoozed-until:";

function hasActiveDayToastSnooze(id: string): boolean {
  try {
    const storageKey = `${DAY_TOAST_SNOOZE_KEY_PREFIX}${id}`;
    const snoozedUntil = Number(localStorage.getItem(storageKey));
    if (Number.isFinite(snoozedUntil) && snoozedUntil > Date.now()) {
      return true;
    }
    localStorage.removeItem(storageKey);
  } catch {
    return false;
  }
  return false;
}

function saveDayToastSnooze(id: string) {
  try {
    localStorage.setItem(
      `${DAY_TOAST_SNOOZE_KEY_PREFIX}${id}`,
      String(Date.now() + DAY_TOAST_SNOOZE_MS),
    );
  } catch {
    return;
  }
}

function useShouldShowToast() {
  const [showToast, setShowToast] = useState(false);

  useMountEffect(() => {
    const timer = setTimeout(() => {
      setShowToast(true);
    }, 500);

    return () => clearTimeout(timer);
  });

  return showToast;
}
