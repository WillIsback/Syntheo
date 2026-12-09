import { create } from "zustand";

// Assistant de configuration d'un serveur (0.9.0) : ouvert depuis l'accueil
// ou les réglages, monté une seule fois au niveau de l'app (ServerWizardHost).

export type WizardKind = "stt" | "llm";

type ServerWizardState = {
  kind: WizardKind | null;
  /** Incrémenté après chaque écriture de l'assistant : sert à remonter les formulaires de « Avancé » (B14). */
  revision: Record<WizardKind, number>;
  open: (kind: WizardKind) => void;
  close: () => void;
  bump: (kind: WizardKind) => void;
};

export const useServerWizard = create<ServerWizardState>((set) => ({
  kind: null,
  revision: { stt: 0, llm: 0 },
  open: (kind) => set({ kind }),
  close: () => set({ kind: null }),
  bump: (kind) =>
    set((state) => ({
      revision: { ...state.revision, [kind]: state.revision[kind] + 1 },
    })),
}));

export function openServerWizard(kind: WizardKind): void {
  useServerWizard.getState().open(kind);
}
