// Annuler et Rétablir propres à une séance de dessin. Toute la séance ne
// compte que pour une étape dans l'historique de la note (spec § 2.1).
export function createHistory<T>(initial: T, limit = 200) {
  const past: T[] = [];
  const future: T[] = [];
  let present = initial;
  return {
    current: () => present,
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    push(next: T) {
      past.push(present);
      if (past.length > limit) past.shift();
      present = next;
      future.length = 0;
    },
    undo(): T {
      const previous = past.pop();
      if (previous !== undefined) {
        future.push(present);
        present = previous;
      }
      return present;
    },
    redo(): T {
      const next = future.pop();
      if (next !== undefined) {
        past.push(present);
        present = next;
      }
      return present;
    },
  };
}
