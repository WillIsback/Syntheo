import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { AdvancedSection } from "./advanced-section";

import { requestSettingFocus, useSettingFocus } from "~/settings/setting-focus";

afterEach(() => {
  cleanup();
  useSettingFocus.getState().clear();
});

function details() {
  return screen.getByText("Advanced").closest("details")!;
}

it("repliée, intitulée « Avancé » seul, avec son explication", () => {
  render(
    <AdvancedSection settingIds={["stt-server", "stt-protocol"]}>
      <p>contenu</p>
    </AdvancedSection>,
  );
  expect(details().open).toBe(false);
  expect(screen.getByText("Advanced").textContent).toBe("Advanced");
  expect(
    screen.getByText(/The same settings as the assistant, in technical form/),
  ).toBeTruthy();
});

it("une demande de focus vers un de ses réglages l'ouvre", async () => {
  render(
    <AdvancedSection settingIds={["stt-server", "stt-protocol"]}>
      <div data-setting-id="stt-protocol">protocole</div>
    </AdvancedSection>,
  );
  act(() => requestSettingFocus("stt-protocol"));
  await waitFor(() => expect(details().open).toBe(true));
});

it("une demande vers un autre réglage la laisse repliée", async () => {
  render(
    <AdvancedSection settingIds={["stt-server"]}>
      <p>contenu</p>
    </AdvancedSection>,
  );
  act(() => requestSettingFocus("stt-on-device-module"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(details().open).toBe(false);
});
