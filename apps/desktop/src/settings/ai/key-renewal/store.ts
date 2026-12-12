import { create } from "zustand";

import { expiringServer, loadRenewalState } from "./schedule";

// Serveur dont la clé arrive à échéance sans renouvellement réussi (issue
// 920), lu par le bandeau. Module léger : les toasts n'importent pas le
// service (base, trousseau, réseau).
export type ExpiringKey = { type: "llm" | "stt"; expires: number };

export const useKeyRenewal = create<{ expiring: ExpiringKey | null }>(() => ({
  expiring: expiringServer(loadRenewalState()),
}));
