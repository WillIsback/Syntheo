import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatElapsed, NoteCapsule, type CapsuleActions } from "./index";

const hoisted = vi.hoisted(() => ({ reduceMotion: false }));

vi.mock("motion/react", () => ({
  useReducedMotion: () => hoisted.reduceMotion,
}));

function makeActions(): CapsuleActions {
  return {
    onCancel: vi.fn(),
    onStart: vi.fn(),
    onStop: vi.fn(),
    onPause: vi.fn(),
    onResume: vi.fn(),
    onCopy: vi.fn(),
    onExport: vi.fn(),
    onAsk: vi.fn(),
  };
}

describe("NoteCapsule", () => {
  beforeEach(() => {
    hoisted.reduceMotion = false;
  });

  afterEach(() => {
    cleanup();
  });

  it("shows the three steps with decorative kanji and marks the current one", () => {
    render(<NoteCapsule stage="listen" actions={makeActions()} />);

    const steps = screen.getByRole("list", { name: "Note steps" });
    const items = Array.from(steps.querySelectorAll("li"));
    expect(items.map((item) => item.textContent)).toEqual([
      "備Prepare",
      "·聴Listen",
      "·結Synthesis",
    ]);
    expect(items.map((item) => item.getAttribute("aria-current"))).toEqual([
      null,
      "step",
      null,
    ]);

    const kanji = Array.from(steps.querySelectorAll(".font-kanji"));
    expect(kanji).toHaveLength(3);
    for (const glyph of kanji) {
      expect(glyph.getAttribute("aria-hidden")).toBe("true");
      expect(glyph.className).toContain("text-[11px]");
      expect(glyph.className).toContain("opacity-60");
    }
  });

  it("uses the capsule tokens: primary pill with the capsule shadow", () => {
    render(<NoteCapsule stage="prepare" actions={makeActions()} />);

    const capsule = screen.getByRole("group", { name: "Note capsule" });
    expect(capsule.className).toContain("bg-primary");
    expect(capsule.className).toContain("text-primary-foreground");
    expect(capsule.className).toContain("rounded-pill");
    expect(capsule.className).toContain("shadow-capsule");
  });

  it("offers Cancel and Start listening (Ctrl+Shift+N) while preparing", () => {
    const actions = makeActions();
    render(<NoteCapsule stage="prepare" actions={actions} />);

    const start = screen.getByRole("button", { name: /Begin listening/ });
    expect(start.className).toContain("bg-recording");
    expect(start.textContent).toContain("Ctrl Shift N");
    expect(start.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+N");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(start);
    expect(actions.onCancel).toHaveBeenCalledTimes(1);
    expect(actions.onStart).toHaveBeenCalledTimes(1);
  });

  it("hides Cancel when there is nowhere to go back to", () => {
    render(
      <NoteCapsule
        stage="prepare"
        actions={{ ...makeActions(), onCancel: undefined }}
      />,
    );

    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("shows the recording dot, timer, level and Finish while listening", () => {
    const actions = makeActions();
    render(
      <NoteCapsule
        stage="listen"
        actions={actions}
        listening={{
          seconds: 754,
          amplitude: 0.5,
          muted: false,
          finalizing: false,
        }}
      />,
    );

    expect(screen.getByRole("timer").textContent).toBe("12:34");
    expect(document.querySelector(".bg-recording")).not.toBeNull();
    expect(
      document
        .querySelector("[data-level-meter]")
        ?.getAttribute("data-animated"),
    ).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(actions.onStop).toHaveBeenCalledTimes(1);
  });

  // Issue 353 : pause dans la même session, visible par un indicateur et un
  // texte (pas seulement une couleur).
  it("offers a focusable Pause listening button while listening", () => {
    const actions = makeActions();
    render(
      <NoteCapsule
        stage="listen"
        actions={actions}
        listening={{
          seconds: 5,
          amplitude: 0,
          muted: false,
          finalizing: false,
        }}
      />,
    );

    const pause = screen.getByRole("button", { name: "Pause listening" });
    expect(pause.textContent).toBe("Put on pause");
    pause.focus();
    expect(document.activeElement).toBe(pause);
    fireEvent.click(pause);
    expect(actions.onPause).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows Paused with a frozen timer, Resume listening and Finish", () => {
    const actions = makeActions();
    render(
      <NoteCapsule
        stage="listen"
        actions={actions}
        listening={{
          seconds: 754,
          amplitude: 0.8,
          muted: false,
          finalizing: false,
          paused: true,
        }}
      />,
    );

    expect(screen.getByRole("status").textContent).toBe("Paused");
    expect(screen.getByRole("timer").textContent).toBe("12:34");
    expect(document.querySelector("[data-paused-indicator]")).not.toBeNull();
    // Plus de point d'enregistrement ni de vumètre : rien n'est capté.
    expect(document.querySelector("span.bg-recording")).toBeNull();
    expect(document.querySelector("[data-level-meter]")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Pause listening" }),
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Resume listening" }));
    fireEvent.click(screen.getByRole("button", { name: "Finish" }));
    expect(actions.onResume).toHaveBeenCalledTimes(1);
    expect(actions.onStop).toHaveBeenCalledTimes(1);
  });

  it("disables both actions while the pause is being saved", () => {
    render(
      <NoteCapsule
        stage="listen"
        actions={makeActions()}
        listening={{
          seconds: 5,
          amplitude: 0,
          muted: false,
          finalizing: true,
          pausing: true,
        }}
      />,
    );

    expect(
      (
        screen.getByRole("button", {
          name: "Pause listening",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByRole("button", { name: "Pause listening" }).textContent,
    ).toBe("Pausing…");
    expect(
      (screen.getByRole("button", { name: "Finish" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("offers Resume listening and Generate the summary when a note has no summary", () => {
    const actions = {
      ...makeActions(),
      onResumeListening: vi.fn(),
      onGenerateSummary: vi.fn(),
    };
    render(<NoteCapsule stage="synthesis" actions={actions} />);

    fireEvent.click(screen.getByRole("button", { name: "Resume listening" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Generate the summary" }),
    );
    expect(actions.onResumeListening).toHaveBeenCalledTimes(1);
    expect(actions.onGenerateSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Copy" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: /Ask the note/ })).toBeNull();
  });

  it("freezes the sound level when the user prefers reduced motion", () => {
    hoisted.reduceMotion = true;
    render(
      <NoteCapsule
        stage="listen"
        actions={makeActions()}
        listening={{
          seconds: 1,
          amplitude: 1,
          muted: false,
          finalizing: false,
        }}
      />,
    );

    const meter = document.querySelector("[data-level-meter]");
    expect(meter?.getAttribute("data-animated")).toBe("false");
    expect(meter?.querySelector(".transition-transform")).toBeNull();
  });

  it("disables Finish while the capture is finalizing", () => {
    render(
      <NoteCapsule
        stage="listen"
        actions={makeActions()}
        listening={{ seconds: 1, amplitude: 0, muted: false, finalizing: true }}
      />,
    );

    expect(
      (screen.getByRole("button", { name: "Finishing…" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("offers Copy, Export and Ask the note (Ctrl J) for the synthesis", () => {
    const actions = makeActions();
    render(<NoteCapsule stage="synthesis" actions={actions} os="mac" />);

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    const ask = screen.getByRole("button", { name: /Ask the note/ });
    expect(ask.textContent).toContain("⌘ J");
    expect(ask.getAttribute("aria-keyshortcuts")).toBe("Meta+J");
    fireEvent.click(ask);

    expect(actions.onCopy).toHaveBeenCalledTimes(1);
    expect(actions.onExport).toHaveBeenCalledTimes(1);
    expect(actions.onAsk).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: /Begin listening/ })).toBe(
      null,
    );
  });
});

// Issue 718 : synthèse coupée par l'administration, « Demander à la note »
// n'est pas proposé.
describe("NoteCapsule without chat", () => {
  it("hides « Ask the note » when no ask action is given", () => {
    const actions = { ...makeActions(), onAsk: undefined };
    render(<NoteCapsule stage="synthesis" actions={actions} os="mac" />);

    expect(screen.queryByRole("button", { name: /Ask the note/ })).toBe(null);
    expect(screen.getByRole("button", { name: "Copy" })).toBeTruthy();
  });
});

describe("formatElapsed", () => {
  it.each([
    [0, "00:00"],
    [59, "00:59"],
    [61, "01:01"],
    [3725, "1:02:05"],
  ])("%i s → %s", (seconds, expected) => {
    expect(formatElapsed(seconds)).toBe(expected);
  });

  // Lot 11 (spec § 11.3) : « Illustrer » entre « Exporter » et « Demander à
  // la note ».
  it("places Illustrate between Export and Ask the note", () => {
    render(
      <NoteCapsule
        stage="synthesis"
        actions={makeActions()}
        illustrate={<button type="button">Illustrate</button>}
      />,
    );
    const names = screen
      .getAllByRole("button")
      .map((button) => button.textContent);
    const at = (label: string) =>
      names.findIndex((name) => name?.startsWith(label));
    expect(at("Export")).toBeLessThan(at("Illustrate"));
    expect(at("Illustrate")).toBeLessThan(at("Ask the note"));
  });
});
