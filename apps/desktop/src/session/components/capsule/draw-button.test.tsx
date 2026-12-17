import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type CapsuleActions, NoteCapsule } from "./index";

vi.mock("motion/react", () => ({ useReducedMotion: () => false }));

afterEach(cleanup);

function renderCapsule(actions: Partial<CapsuleActions>, paused = false) {
  render(
    <NoteCapsule
      stage="listen"
      actions={
        {
          onStop: vi.fn(),
          onPause: vi.fn(),
          onResume: vi.fn(),
          ...actions,
        } as CapsuleActions
      }
      listening={{
        seconds: 12,
        amplitude: 0.5,
        muted: false,
        speakerMuted: false,
        finalizing: false,
        paused,
      }}
    />,
  );
}

describe("crayon de la capsule (issue 756)", () => {
  it("ouvre un dessin pendant l'écoute, avec le raccourci annoncé", () => {
    const onDraw = vi.fn();
    renderCapsule({ onDraw });
    const button = screen.getByRole("button", { name: "Draw" });
    expect(button.getAttribute("aria-keyshortcuts")).toMatch(/Shift\+D$/);
    fireEvent.click(button);
    expect(onDraw).toHaveBeenCalledTimes(1);
  });

  it("n'apparaît pas sans action ni en pause", () => {
    renderCapsule({});
    expect(screen.queryByRole("button", { name: "Draw" })).toBeNull();
    cleanup();
    renderCapsule({ onDraw: vi.fn() }, true);
    expect(screen.queryByRole("button", { name: "Draw" })).toBeNull();
  });
});
