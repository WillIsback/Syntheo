import { describe, expect, it, vi } from "vitest";

import { createToastRegistry, getToastToShow } from "./registry";

type RegistryParams = Parameters<typeof createToastRegistry>[0];

const baseParams: RegistryParams = {
  hasLLMConfigured: true,
  hasSttConfigured: true,
  isAiTranscriptionTabActive: false,
  isAiIntelligenceTabActive: false,
  onOpenLLMSettings: vi.fn(),
  onOpenSTTSettings: vi.fn(),
};

type Toast = NonNullable<ReturnType<typeof getToastToShow>>;

function showToast(
  overrides: Partial<RegistryParams> = {},
  isDismissed: (toast: Toast) => boolean = () => false,
) {
  return getToastToShow(
    createToastRegistry({ ...baseParams, ...overrides }),
    isDismissed,
  );
}

describe("sidebar toast registry", () => {
  // Issue 778 : à 910×600, la demande de fournisseur recouvrait
  // « Commencer l'écoute » sans pouvoir être fermée. Tous les toasts du
  // registre se ferment désormais pour la session.
  it("lets every registry toast be closed for the session", () => {
    const params: RegistryParams = {
      ...baseParams,
      updateToast: {
        id: "update-available",
        description: "Version 0.8.2 is available",
        lifecycle: {
          type: "persistent",
          dismissal: "session",
          dismissalId: "update-available-0.8.2",
        },
      },
      hasLLMConfigured: false,
      hasSttConfigured: false,
      onDeviceNotReady: true,
    };
    for (const entry of createToastRegistry(params)) {
      expect(entry.toast.lifecycle).toMatchObject({
        type: "persistent",
        dismissal: "session",
      });
    }
  });

  it("hides the missing-stt notice once closed for the session", () => {
    expect(showToast({ hasSttConfigured: false })?.id).toBe("missing-stt");
    expect(
      showToast(
        { hasSttConfigured: false },
        (toast) => toast.id === "missing-stt",
      ),
    ).toBeNull();
  });

  // Issue 632 : la demande de modèle de langage se ferme pour la session
  // (elle recouvrait la capsule dans une fenêtre étroite) et revient au
  // lancement suivant.
  it("lets the missing-llm notice be closed for the session only", () => {
    const toast = showToast({ hasLLMConfigured: false });

    expect(toast?.id).toBe("missing-llm");
    expect(toast?.lifecycle).toEqual({
      type: "persistent",
      dismissal: "session",
    });
  });

  // Issue 707 : synthèse coupée par l'administration.
  it("never asks for a language model when synthesis is managed off", () => {
    expect(
      showToast({ hasLLMConfigured: false, llmManagedOff: true }),
    ).toBeNull();
  });

  // Issue 763 : modèles « Sur ce poste » d'une autre version.
  it("offers the models update instead of a generic not-ready notice", () => {
    const onUpdateOnDeviceModels = vi.fn();
    const toast = showToast({
      onDeviceNotReady: true,
      onDeviceModelsUpdate: true,
      onUpdateOnDeviceModels,
    });

    expect(toast?.id).toBe("on-device-models-update");
    expect(toast?.description).toBe(
      "The transcription models of this computer need an update",
    );
    expect(toast?.primaryAction?.label).toBe("Update the models");
    expect(toast?.lifecycle).toEqual({
      type: "persistent",
      dismissal: "session",
    });
    void toast?.primaryAction?.onClick();
    expect(onUpdateOnDeviceModels).toHaveBeenCalledOnce();

    expect(showToast({ onDeviceNotReady: true })?.id).toBe(
      "on-device-not-ready",
    );
    expect(
      showToast({
        onDeviceNotReady: true,
        onDeviceModelsUpdate: true,
        isAiTranscriptionTabActive: true,
      }),
    ).toBeNull();
  });

  // Issue 787 : fermer « …doivent être mis à jour » faisait apparaître
  // aussitôt « La transcription sur ce poste n'est pas prête » pour le même
  // état ; il fallait fermer deux fois.
  it("does not follow a closed models update with a not-ready notice", () => {
    expect(
      showToast(
        { onDeviceNotReady: true, onDeviceModelsUpdate: true },
        (toast) => toast.id === "on-device-models-update",
      ),
    ).toBeNull();
  });

  // Issue 787 : à 910×600, « Modèle de langue requis » recouvrait
  // « Revenir au serveur » dans Paramètres › Transcription.
  it("keeps the missing-llm notice off the transcription settings", () => {
    expect(
      showToast({ hasLLMConfigured: false, isAiTranscriptionTabActive: true }),
    ).toBeNull();
  });

  it("never shows sign-in or upgrade prompts (no account)", () => {
    // Fully configured on-prem providers: nothing to promote.
    expect(showToast()).toBeNull();
    const ids = createToastRegistry(baseParams).map((entry) => entry.toast.id);
    expect(ids).not.toContain("sign-in-benefits");
    expect(ids).not.toContain("upgrade-to-pro");
  });

  it("never shows desktop update prompts (no updater)", () => {
    const ids = createToastRegistry(baseParams).map((entry) => entry.toast.id);
    expect(ids.some((id) => id.startsWith("desktop-update:"))).toBe(false);
  });

  // Le contenu du toast de mise à jour est testé dans update-toast.test.ts.
  it("shows the update toast first, until it is dismissed for the session", () => {
    const updateToast = {
      id: "update-available",
      description: "Version 0.7.4 is available",
      lifecycle: {
        type: "persistent" as const,
        dismissal: "session" as const,
        dismissalId: "update-available-0.7.4",
      },
    };
    expect(showToast({ updateToast, hasSttConfigured: false })?.id).toBe(
      "update-available",
    );
    expect(
      showToast(
        { updateToast, hasSttConfigured: false },
        (dismissed) => dismissed.id === "update-available",
      )?.id,
    ).toBe("missing-stt");
    expect(showToast({ updateToast: null })).toBeNull();
  });
});

// Story 7 : sur l'accueil, le bandeau dit déjà que la transcription n'est
// pas prête.
describe("accueil", () => {
  it("keeps quiet about transcription on the home page, where the banner says it", () => {
    expect(
      showToast({ hasSttConfigured: false, isHomeTabActive: true })?.id,
    ).not.toBe("missing-stt");
    expect(
      showToast({
        onDeviceNotReady: true,
        onDeviceModelsUpdate: true,
        isHomeTabActive: true,
      })?.id,
    ).not.toBe("on-device-models-update");
    expect(
      showToast({ onDeviceNotReady: true, isHomeTabActive: true })?.id,
    ).not.toBe("on-device-not-ready");
    expect(showToast({ hasSttConfigured: false })?.id).toBe("missing-stt");
  });
});

// Issues 943 et 949 : serveur sans clé que la sonde voit refuser. Le toast
// dit que la clé manque et mène à sa saisie ; ni « Fournisseur requis », ni
// « Modèle de langage requis ». L'accueil principal a son rappel.
describe("clé manquante", () => {
  it("asks for the transcription key, not for a provider", () => {
    const onEnterSttKey = vi.fn();
    const toast = showToast({ sttKeyMissing: true, onEnterSttKey });
    expect(toast?.id).toBe("stt-key-missing");
    expect(toast?.description).toBe("The transcription server needs a key");
    toast?.primaryAction?.onClick();
    expect(onEnterSttKey).toHaveBeenCalledTimes(1);
    expect(
      showToast({ sttKeyMissing: true, isHomeTabActive: true })?.id,
    ).toBeUndefined();
    expect(
      showToast({ sttKeyMissing: true, isAiTranscriptionTabActive: true })?.id,
    ).toBeUndefined();
  });

  it("asks for the summary key, outside the home page and the settings", () => {
    const onEnterLlmKey = vi.fn();
    const toast = showToast({ llmKeyMissing: true, onEnterLlmKey });
    expect(toast?.id).toBe("llm-key-missing");
    expect(toast?.description).toBe("The summary server needs a key");
    toast?.primaryAction?.onClick();
    expect(onEnterLlmKey).toHaveBeenCalledTimes(1);
    for (const where of [
      { isHomeTabActive: true },
      { isAiIntelligenceTabActive: true },
    ]) {
      expect(showToast({ llmKeyMissing: true, ...where })?.id).toBeUndefined();
    }
  });
});
