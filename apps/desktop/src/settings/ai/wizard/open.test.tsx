import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ServerWizardHost } from "./host";
import { openServerWizard, useServerWizard } from "./open";

const mocks = vi.hoisted(() => ({
  intelligence: { managed: false, blocked: false },
}));

vi.mock("~/settings/managed", () => ({
  useIntelligenceDisabled: () => mocks.intelligence,
}));
vi.mock("./dialog", () => ({
  ServerWizardDialog: () => <div role="dialog" />,
}));

beforeEach(() => {
  mocks.intelligence = { managed: false, blocked: false };
  useServerWizard.getState().close();
});

afterEach(cleanup);

test("openServerWizard ouvre l'assistant demandé", () => {
  openServerWizard("llm");
  expect(useServerWizard.getState().kind).toBe("llm");
  useServerWizard.getState().close();
  expect(useServerWizard.getState().kind).toBeNull();
});

// Issue 939 : ouverture directe sur la clé, oubliée à la fermeture.
test("openServerWizard peut ouvrir sur la clé", () => {
  openServerWizard("llm", { step: "key" });
  expect(useServerWizard.getState()).toMatchObject({
    kind: "llm",
    start: "key",
  });
  useServerWizard.getState().close();
  openServerWizard("stt");
  expect(useServerWizard.getState().start).toBe("address");
});

test("bump incrémente la révision du seul type concerné", () => {
  const before = useServerWizard.getState().revision;
  useServerWizard.getState().bump("stt");
  expect(useServerWizard.getState().revision).toEqual({
    stt: before.stt + 1,
    llm: before.llm,
  });
});

test("l'hôte montre l'assistant ouvert", () => {
  render(<ServerWizardHost />);
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => openServerWizard("stt"));
  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("l'hôte n'ouvre pas la synthèse coupée par l'administration", async () => {
  mocks.intelligence = { managed: true, blocked: true };
  render(<ServerWizardHost />);
  act(() => openServerWizard("llm"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(useServerWizard.getState().kind).toBeNull());
});
