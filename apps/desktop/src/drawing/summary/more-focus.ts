// Retour du focus au bouton « … » après l'envoi d'une consigne (QA
// 0.10.0-13 et -14). Pendant la mise au propre, le pied laisse place à
// « Mise au propre… », puis update() recrée la vue du nœud : le pied est
// remonté. Le drapeau est donc tenu ici, par session et figure, hors du
// composant.
const wanted = new Map<string, number>();
/** Au-delà, une consigne oubliée (note fermée entre-temps) ne compte plus. */
const WANT_WINDOW = 120_000;

/** Clé d'une figure : son croquis, sinon le schéma tiré de la synthèse. */
export function moreFocusKey(
  sessionId: string,
  sketchAttachmentId: string | null,
): string {
  return `${sessionId}:${sketchAttachmentId ?? "synthese"}`;
}

export function wantMoreFocus(key: string) {
  wanted.set(key, Date.now());
}

function takeWanted(key: string): boolean {
  const since = wanted.get(key);
  wanted.delete(key);
  return since !== undefined && Date.now() - since < WANT_WINDOW;
}

/** Figures dont le « … » vient de reprendre le focus : retour en cours. */
const restoring = new Map<string, number>();
/** Durée pendant laquelle un remontage du pied rend encore le focus (ms). */
const RESTORE_WINDOW = 5000;

/** Dernier bouton « … » vu par figure, pour le détachement (ref nul). */
const buttons = new Map<string, HTMLElement>();

/**
 * Callback ref du bouton « … » (`ready` : plus de calcul en cours). À son
 * retour, il reprend le focus s'il est libre ; si l'utilisateur est parti
 * écrire ailleurs pendant la mise au propre, on ne le ramène pas. Si la vue
 * du nœud est recréée juste après, le bouton retiré repasse la main au
 * suivant. Radix (Slot) rappelle le ref avec `null` au détachement.
 */
export function takeMoreFocus(
  key: string,
  button: HTMLElement | null,
  ready: boolean,
) {
  if (!button) {
    const old = buttons.get(key);
    buttons.delete(key);
    if (old) detached(key, old);
    return;
  }
  buttons.set(key, button);
  if (!ready || !takeWanted(key)) return;
  const active = button.ownerDocument.activeElement;
  // Le ref est rappelé à chaque rendu : un bouton qui a déjà le focus le
  // garde, et le retour reste en cours.
  const free =
    !active || active === button.ownerDocument.body || active === button;
  if (!free) return;
  if (active !== button) button.focus();
  restoring.set(key, restoring.get(key) ?? Date.now());
  button.addEventListener(
    "blur",
    (event) => {
      // Parti ailleurs, bouton toujours là : l'utilisateur a quitté le « … ».
      if (event.relatedTarget || button.isConnected) restoring.delete(key);
    },
    { once: true },
  );
}

function detached(key: string, button: HTMLElement) {
  const since = restoring.get(key);
  if (since === undefined) return;
  const active = button.ownerDocument.activeElement;
  const kept = active === button || active === button.ownerDocument.body;
  if (kept && Date.now() - since < RESTORE_WINDOW) wanted.set(key, since);
  else restoring.delete(key);
}
