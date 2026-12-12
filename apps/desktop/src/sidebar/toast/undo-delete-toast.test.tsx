import { i18n } from "@lingui/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  message: vi.fn(),
  error: vi.fn(),
  dismiss: vi.fn(),
  openCurrent: vi.fn(),
  restoreDeletedSession: vi.fn(),
}));

vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: {
    message: mocks.message,
    error: mocks.error,
    dismiss: mocks.dismiss,
  },
}));

vi.mock("~/session/queries", () => ({
  restoreDeletedSession: mocks.restoreDeletedSession,
}));

vi.mock("~/store/zustand/tabs", () => ({
  useTabs: (selector: (state: { openCurrent: () => void }) => unknown) =>
    selector({ openCurrent: mocks.openCurrent }),
}));

import { UndoDeleteToast } from "./undo-delete-toast";

import { messages as frMessages } from "~/i18n/locales/fr/messages";
import { useUndoDelete } from "~/store/zustand/undo-delete";

// Issue 820 : en français, le toast s'accorde avec « note ».
describe("UndoDeleteToast en français", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUndoDelete.setState({ pendingDeletions: {} });
    mocks.message.mockClear();
    i18n.load("fr", frMessages);
    i18n.activate("fr");
  });

  afterEach(() => {
    for (const pending of Object.values(
      useUndoDelete.getState().pendingDeletions,
    )) {
      if (pending.timeoutId) clearTimeout(pending.timeoutId);
    }
    useUndoDelete.setState({ pendingDeletions: {} });
    i18n.activate("en");
    cleanup();
    vi.useRealTimers();
  });

  const renderToast = () =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UndoDeleteToast />
      </QueryClientProvider>,
    );

  it("dit « Note supprimée » pour une note", () => {
    act(() => {
      useUndoDelete.getState().addDeletion({
        session: { id: "session-1", title: "Import en échec" },
        tombstone: "tombstone",
        deletedAt: Date.now(),
      });
    });
    renderToast();

    expect(mocks.message).toHaveBeenCalledWith(
      "Note supprimée\u00a0: Import en échec",
      expect.anything(),
    );
  });

  it("accorde le nombre de notes supprimées", () => {
    act(() => {
      for (const id of ["session-1", "session-2"]) {
        useUndoDelete.getState().addDeletion(
          {
            session: { id, title: id },
            tombstone: id,
            deletedAt: Date.now(),
          },
          undefined,
          "batch-1",
        );
      }
    });
    renderToast();

    expect(mocks.message).toHaveBeenLastCalledWith(
      "2 notes supprimées",
      expect.anything(),
    );
  });
});

describe("UndoDeleteToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useUndoDelete.setState({ pendingDeletions: {} });
    mocks.message.mockClear();
    mocks.error.mockClear();
    mocks.dismiss.mockClear();
    mocks.openCurrent.mockClear();
    mocks.restoreDeletedSession.mockClear();
  });

  afterEach(() => {
    for (const pending of Object.values(
      useUndoDelete.getState().pendingDeletions,
    )) {
      if (pending.timeoutId) clearTimeout(pending.timeoutId);
    }
    useUndoDelete.setState({ pendingDeletions: {} });
    cleanup();
    vi.useRealTimers();
  });

  it("renders undo deletion through the shared toaster", () => {
    act(() => {
      useUndoDelete.getState().addDeletion({
        session: { id: "session-1", title: "Design sync" },
        tombstone: "tombstone",
        deletedAt: Date.now(),
      });
    });

    const queryClient = new QueryClient();
    const view = render(
      <QueryClientProvider client={queryClient}>
        <UndoDeleteToast />
      </QueryClientProvider>,
    );

    expect(mocks.message).toHaveBeenCalledWith(
      "Design sync deleted",
      expect.objectContaining({
        id: "undo-delete:session-1",
        duration: Infinity,
        closeButton: false,
        dismissible: false,
        action: expect.objectContaining({ label: "Undo" }),
      }),
    );
    view.unmount();
    expect(mocks.dismiss).toHaveBeenCalledWith("undo-delete:session-1");
  });

  it("dismisses the toast and reopens the tab before the restore resolves", () => {
    // Never resolves: undo feedback must not wait for the restore write.
    mocks.restoreDeletedSession.mockImplementationOnce(
      () => new Promise(() => {}),
    );

    act(() => {
      useUndoDelete.getState().addDeletion({
        session: { id: "session-1", title: "Design sync" },
        tombstone: "tombstone",
        deletedAt: Date.now(),
      });
    });

    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <UndoDeleteToast />
      </QueryClientProvider>,
    );

    const options =
      mocks.message.mock.calls[mocks.message.mock.calls.length - 1][1];
    act(() => {
      options.action.onClick();
    });

    expect(mocks.restoreDeletedSession).toHaveBeenCalledOnce();
    expect(mocks.openCurrent).toHaveBeenCalledWith({
      type: "sessions",
      id: "session-1",
    });
    expect(useUndoDelete.getState().pendingDeletions).toEqual({});
  });

  it("updates a batch toast when later deletions join the batch", async () => {
    const queryClient = new QueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <UndoDeleteToast />
      </QueryClientProvider>,
    );

    act(() => {
      useUndoDelete.getState().addDeletion(
        {
          session: { id: "session-1", title: "Design sync" },
          tombstone: "tombstone-1",
          deletedAt: Date.now(),
        },
        undefined,
        "batch-1",
      );
    });

    expect(mocks.message).toHaveBeenLastCalledWith(
      "1 note deleted",
      expect.objectContaining({ id: "undo-delete:batch-1" }),
    );

    act(() => {
      useUndoDelete.getState().addDeletion(
        {
          session: { id: "session-2", title: "Weekly review" },
          tombstone: "tombstone-2",
          deletedAt: Date.now(),
        },
        undefined,
        "batch-1",
      );
    });

    expect(mocks.message).toHaveBeenLastCalledWith(
      "2 notes deleted",
      expect.objectContaining({ id: "undo-delete:batch-1" }),
    );

    const options =
      mocks.message.mock.calls[mocks.message.mock.calls.length - 1][1];
    await act(async () => {
      options.action.onClick();
      await Promise.resolve();
    });

    expect(mocks.restoreDeletedSession).toHaveBeenCalledTimes(2);
    expect(mocks.restoreDeletedSession).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        session: expect.objectContaining({ id: "session-1" }),
      }),
    );
    expect(mocks.restoreDeletedSession).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        session: expect.objectContaining({ id: "session-2" }),
      }),
    );
  });
});
