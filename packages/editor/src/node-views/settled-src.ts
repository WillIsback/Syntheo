// Image remplacée sans trou (retour de William, alpha 0.10.0-4) : quand la
// source change (croquis remplacé par son schéma mis au propre, Régénérer…),
// l'ancienne image reste affichée jusqu'à ce que la nouvelle soit chargée et
// décodée ; l'échange se fait alors d'un coup, sans cadre vide ni saut de
// hauteur. Un échec de décodage n'empêche pas l'échange.
import { useEffect, useState } from "react";

export function useSettledSrc(src: string | undefined): string | undefined {
  const [shown, setShown] = useState(src);

  useEffect(() => {
    if (src === shown) return;
    if (!src || !shown || typeof Image === "undefined") {
      setShown(src);
      return;
    }
    let current = true;
    const next = new Image();
    next.src = src;
    const swap = () => {
      if (current) setShown(src);
    };
    // jsdom et quelques moteurs n'ont pas decode() : échange immédiat.
    if (typeof next.decode === "function") next.decode().then(swap, swap);
    else swap();
    return () => {
      current = false;
    };
  }, [src, shown]);

  return shown;
}
