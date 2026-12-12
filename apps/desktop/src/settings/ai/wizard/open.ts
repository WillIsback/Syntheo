import { create } from "zustand";

// Assistant de configuration d'un serveur (0.9.0) : ouvert depuis l'accueil
// ou les réglages, monté une seule fois au niveau de l'app (ServerWizardHost).

export type WizardKind = "stt" | "llm";

/** Étape d'ouverture : « key » mène tout droit à la clé d'un serveur enregistré (issue 939). */
export type WizardStart = "address" | "key";

type ServerWizardState = {
  kind: WizardKind | null;
  start: WizardStart;
  /** Incrémenté après chaque écriture de l'assistant : sert à remonter les formulaires de « Avancé » (B14). */
  revision: Record<WizardKind, number>;
  open: (kind: WizardKind, options?: { step?: WizardStart }) => void;
  close: () => void;
  bump: (kind: WizardKind) => void;
};

export const useServerWizard = create<ServerWizardState>((set) => ({
  kind: null,
  start: "address",
  revision: { stt: 0, llm: 0 },
  open: (kind, options) => set({ kind, start: options?.step ?? "address" }),
  close: () => set({ kind: null, start: "address" }),
  bump: (kind) =>
    set((state) => ({
      revision: { ...state.revision, [kind]: state.revision[kind] + 1 },
    })),
}));

export function openServerWizard(
  kind: WizardKind,
  options?: { step?: WizardStart },
): void {
  useServerWizard.getState().open(kind, options);
}
