import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Lot 11, « Illustrer » (spec § 11.3) : entre « Exporter » et « Demander à
// la note », un menu Schéma, Tableau et Croquis ; désactivé sans modèle,
// synthèse coupée, ou pendant une illustration.
const mocks = vi.hoisted(() => ({
  model: { provider: "custom.chat" } as unknown,
  blocked: false,
  runIllustration: vi.fn(),
  toast: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("~/ai/hooks", () => ({ useLanguageModel: () => mocks.model }));
vi.mock("~/settings/managed", () => ({
  useIntelligenceDisabled: () => ({ blocked: mocks.blocked }),
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: Object.assign(mocks.toast, { error: mocks.toastError }),
}));
vi.mock("~/drawing/illustrate/run", async (original) => ({
  ...(await original<object>()),
  runIllustration: mocks.runIllustration,
}));
vi.mock("@syntheo/ui/components/ui/dropdown-menu", () => ({
  appFloatingMenuPanelClassName: "",
  AppFloatingPanel: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenu: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  DropdownMenuItem: ({
    children,
    onSelect,
  }: {
    children: React.ReactNode;
    onSelect: () => void;
  }) => (
    <button type="button" role="menuitem" onClick={onSelect}>
      {children}
    </button>
  ),
}));

import { CapsuleIllustrateMenu } from "./illustrate-menu";

import { useIllustrationStore } from "~/drawing/illustrate/run";

const props = {
  sessionId: "s",
  enhancedNoteId: "note-1",
  summary: "## Actions\n- A",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.model = { provider: "custom.chat" };
  mocks.blocked = false;
  useIllustrationStore.setState({ pending: {} });
});
afterEach(cleanup);

describe("menu « Illustrer » de la capsule", () => {
  it("propose Schéma, Tableau et Croquis, et lance celui choisi", async () => {
    mocks.runIllustration.mockResolvedValue("done");
    render(<CapsuleIllustrateMenu {...props} />);
    expect(screen.getByRole("button", { name: "Illustrate" })).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual([
      "Diagram",
      "Table",
      "Sketch",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Table" }));
    await waitFor(() => expect(mocks.runIllustration).toHaveBeenCalled());
    expect(mocks.runIllustration.mock.calls[0][0]).toMatchObject({
      kind: "tableau",
      sessionId: "s",
      enhancedNoteId: "note-1",
      summary: props.summary,
      model: mocks.model,
    });
  });

  it("le dit quand la synthèse ne donne rien, ou quand l'illustration échoue", async () => {
    mocks.runIllustration
      .mockResolvedValueOnce("empty")
      .mockResolvedValueOnce("failed");
    render(<CapsuleIllustrateMenu {...props} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "Diagram" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("menuitem", { name: "Sketch" }));
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled());
  });

  it("est désactivé sans modèle, synthèse coupée, synthèse vide ou pendant une illustration", () => {
    const button = () =>
      screen.getByRole("button", { name: /Illustrat/ }) as HTMLButtonElement;
    mocks.model = null;
    const { rerender } = render(<CapsuleIllustrateMenu {...props} />);
    expect(button().disabled).toBe(true);
    mocks.model = { provider: "custom.chat" };
    mocks.blocked = true;
    rerender(<CapsuleIllustrateMenu {...props} />);
    expect(button().disabled).toBe(true);
    mocks.blocked = false;
    rerender(<CapsuleIllustrateMenu {...props} summary=" " />);
    expect(button().disabled).toBe(true);
    rerender(<CapsuleIllustrateMenu {...props} />);
    expect(button().disabled).toBe(false);
    useIllustrationStore.setState({ pending: { s: "schema" } });
    rerender(<CapsuleIllustrateMenu {...props} />);
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe("Illustrating…");
  });
});
