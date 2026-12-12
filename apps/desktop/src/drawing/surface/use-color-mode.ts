import { useEffect, useState } from "react";

import type { SketchMode } from "../sketch/ink";

function current(): SketchMode {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

/** Thème affiché (classe `dark` posée par `shared/theme/apply.ts`). */
export function useColorMode(): SketchMode {
  const [mode, setMode] = useState<SketchMode>(current);
  useEffect(() => {
    const observer = new MutationObserver(() => setMode(current()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return mode;
}
