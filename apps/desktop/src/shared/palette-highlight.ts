import { type RefObject, useLayoutEffect, useRef } from "react";

// Surbrillance de la palette quand la liste change (issue 818). cmdk garde
// l'élément surligné par sa valeur : quand un résultat s'insère en tête
// palette ouverte (réunion importée par le CLI), la surbrillance restait sur
// l'ancien élément, qui avait glissé d'un rang, et Entrée ouvrait une autre
// note que celle en tête. Règle : dès que les résultats affichés changent
// (ajout, retrait ou ordre), la surbrillance revient sur le premier. Tant
// qu'ils ne changent pas, le choix fait au clavier est gardé.
export function useFirstItemOnListChange(
  listRef: RefObject<HTMLElement | null>,
  select: (value: string) => void,
) {
  const shown = useRef<string | null>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const values = Array.from(
      list.querySelectorAll<HTMLElement>(
        "[cmdk-item]:not([data-disabled='true'])",
      ),
      (item) => item.getAttribute("data-value") ?? "",
    );
    const key = values.join("\u0000");
    if (key === shown.current) return;
    shown.current = key;
    if (values[0] !== undefined) select(values[0]);
  });
}
