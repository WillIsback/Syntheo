import { afterEach, describe, expect, it } from "vitest";

import {
  getEscapeShortcutContext,
  shouldSkipEscapeShortcut,
} from "./useMainShortcuts";

// Issue 755 : Échap dans le cadre de dessin termine le dessin ; il ne doit
// pas, en plus, renvoyer à l'accueil.
function escapeFrom(target: HTMLElement) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
  });
  const context = getEscapeShortcutContext(target);
  event.preventDefault();
  return shouldSkipEscapeShortcut(event, context);
}

describe("Échap dans une note", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("laisse la main à un élément qui consomme Échap", () => {
    document.body.innerHTML = `<div data-session-surface><div class="ProseMirror"><div data-escape-consumer tabindex="0" id="surface"></div></div></div>`;
    const surface = document.getElementById("surface")!;
    surface.focus();
    expect(escapeFrom(surface)).toBe(true);
  });

  it("renvoie toujours à l'accueil depuis la surface de session", () => {
    document.body.innerHTML = `<div data-session-surface><div tabindex="0" id="zone"></div></div>`;
    const zone = document.getElementById("zone")!;
    zone.focus();
    expect(escapeFrom(zone)).toBe(false);
  });
});

// Issue 993 : un menu de l'éditeur (« / », mentions) encore ouvert quand le
// focus a quitté la note (cadre de dessin, surface de session) : Échap ne
// ramène pas à l'accueil.
describe("Échap avec un menu de l'éditeur ouvert", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("ne quitte pas la note, même sans que l'éditeur ait vu la touche", () => {
    document.body.innerHTML = `<div data-session-surface><div tabindex="0" id="zone"></div></div><div data-editor-escape-consumer>Commandes</div>`;
    const zone = document.getElementById("zone")!;
    zone.focus();
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      cancelable: true,
    });
    const context = getEscapeShortcutContext(zone);
    expect(shouldSkipEscapeShortcut(event, context)).toBe(true);
  });
});
