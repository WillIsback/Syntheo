/** @vitest-environment jsdom */

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { dismissAppToasts } from "@syntheo/ui/components/ui/app-toast";

import { LocalizedToaster } from "./localized-toaster";

// Issue 909 : dans une petite fenêtre, les toasts recouvraient la capsule
// d'écoute et interceptaient les clics sur « Terminer ». Ils se placent
// désormais au-dessus de la capsule affichée.

const WINDOW_HEIGHT = 600;

function mountCapsule(top: number, height = 44): HTMLElement {
  const capsule = document.createElement("div");
  capsule.setAttribute("data-note-capsule", "");
  capsule.getBoundingClientRect = () =>
    ({
      top,
      bottom: top + height,
      height,
      left: 300,
      right: 700,
      width: 400,
      x: 300,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
  document.body.appendChild(capsule);
  return capsule;
}

function toaster(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-app-toaster]")!;
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
}

afterEach(() => {
  dismissAppToasts();
  cleanup();
  document.querySelectorAll("[data-note-capsule]").forEach((el) => el.remove());
});

describe("LocalizedToaster et capsule d'écoute", () => {
  it("garde sa position par défaut sans capsule", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: WINDOW_HEIGHT,
    });
    render(<LocalizedToaster position="bottom-right" />);
    await flush();
    expect(toaster().style.bottom).toBe("");
  });

  it("se place au-dessus d'une capsule déjà affichée", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: WINDOW_HEIGHT,
    });
    mountCapsule(534);
    render(<LocalizedToaster position="bottom-right" />);
    await flush();
    // 600 - 534 = 66 px jusqu'au haut de la capsule, plus 8 px d'écart.
    expect(toaster().style.bottom).toBe("74px");
  });

  it("suit l'apparition puis le retrait de la capsule", async () => {
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      value: WINDOW_HEIGHT,
    });
    render(<LocalizedToaster position="bottom-right" />);
    await flush();
    const capsule = mountCapsule(534);
    await flush();
    expect(toaster().style.bottom).toBe("74px");
    capsule.remove();
    await flush();
    expect(toaster().style.bottom).toBe("");
  });
});
