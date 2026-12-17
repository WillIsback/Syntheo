import { useEditorEventListener } from "@handlewithcare/react-prosemirror";
import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";

// Navigation clavier d'une liste de suggestions ouverte dans l'éditeur :
// Échap la ferme, haut et bas changent la sélection, Entrée la choisit.
export function useListKeyboard<T>({
  active,
  items,
  selectedIndex,
  setSelectedIndex,
  onDismiss,
  onChoose,
}: {
  active: boolean;
  items: readonly T[];
  selectedIndex: number;
  setSelectedIndex: Dispatch<SetStateAction<number>>;
  onDismiss: () => void;
  onChoose: (item: T) => void;
}) {
  useEditorEventListener("keydown", (_view, event) => {
    if (!active || items.length === 0) return false;

    if (event.key === "Escape") {
      event.preventDefault();
      onDismiss();
      return true;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedIndex((prev) => (prev + items.length - 1) % items.length);
      return true;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % items.length);
      return true;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const item = items[selectedIndex];
      if (item) onChoose(item);
      return true;
    }

    return false;
  });

  // Issue 993 (suite) : le focus quitte l'éditeur (cadre de dessin, autre
  // zone de la note) : la liste se ferme, sauf si le focus passe dans la
  // liste elle-même.
  useEditorEventListener("blur", (_view, event) => {
    if (!active) return false;
    const next = (event as FocusEvent).relatedTarget;
    const intoList =
      next instanceof Element &&
      next.closest("[data-editor-escape-consumer]") !== null;
    if (!intoList) onDismiss();
    return false;
  });

  // Échap pressé hors de l'éditeur, qui ne le voit pas : la liste se ferme
  // au premier appui, où que soit le focus.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  const open = active && items.length > 0;
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        dismissRef.current();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);
}
