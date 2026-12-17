import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { PasteKeyOfferView, looksLikeKey } from "./paste-key-offer";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

const KEY = "sk-abcdefghijklmnopqrstuvwxyz012345";

beforeAll(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
});
afterEach(cleanup);

function setup({
  clipboard = KEY,
  probe = vi.fn(async () => ({ ok: true }) as const),
  eligible = true,
}: {
  clipboard?: string | null;
  probe?: ReturnType<typeof vi.fn>;
  eligible?: boolean;
} = {}) {
  const readClipboard = vi.fn(async () => clipboard);
  const save = vi.fn(async () => {});
  render(
    <I18nProvider i18n={i18n}>
      <PasteKeyOfferView
        kind="llm"
        baseUrl="https://ia.example.test/v1"
        eligible={eligible}
        readClipboard={readClipboard}
        probe={probe as never}
        save={save}
      />
    </I18nProvider>,
  );
  return { readClipboard, save, probe };
}

async function focusWindow() {
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
}

describe("coller la clé copiée", () => {
  it("recognizes a key, and nothing else", () => {
    expect(looksLikeKey(` ${KEY}\n`)).toBe(true);
    expect(looksLikeKey("sk-short")).toBe(false);
    expect(looksLikeKey("hello sk-abcdefghijklmnopqrstuvwxyz")).toBe(false);
    expect(looksLikeKey(`${KEY} ${KEY}`)).toBe(false);
  });

  it("reads the clipboard only when the window gets the focus back", async () => {
    const { readClipboard } = setup();
    expect(readClipboard).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "Paste the copied key" }),
    ).toBeNull();
    await focusWindow();
    expect(readClipboard).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("button", { name: "Paste the copied key" }),
    ).toBeTruthy();
  });

  it("offers nothing for other clipboard text, or when the key is fine", async () => {
    const other = setup({ clipboard: "meeting notes" });
    await focusWindow();
    expect(
      screen.queryByRole("button", { name: "Paste the copied key" }),
    ).toBeNull();
    cleanup();
    const fine = setup({ eligible: false });
    await focusWindow();
    expect(fine.readClipboard).not.toHaveBeenCalled();
    expect(other.save).not.toHaveBeenCalled();
  });

  it("keeps nothing when the offer is declined", async () => {
    const { readClipboard, save, probe } = setup();
    await focusWindow();
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(
      screen.queryByRole("button", { name: "Paste the copied key" }),
    ).toBeNull();
    expect(readClipboard).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("checks the key at once, then saves it", async () => {
    const { save, probe } = setup();
    await focusWindow();
    fireEvent.click(
      await screen.findByRole("button", { name: "Paste the copied key" }),
    );
    await waitFor(() => expect(save).toHaveBeenCalledWith(KEY));
    expect(probe).toHaveBeenCalledWith(KEY);
    expect(await screen.findByRole("status")).toHaveProperty(
      "textContent",
      "Key saved: the server accepts it.",
    );
    expect(document.body.textContent).not.toContain(KEY);
  });

  it("says when the server refuses the key (401)", async () => {
    const { save } = setup({
      probe: vi.fn(async () => ({
        ok: false,
        reason: "unauthorized",
        status: 401,
      })),
    });
    await focusWindow();
    fireEvent.click(
      await screen.findByRole("button", { name: "Paste the copied key" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "does not accept this key",
    );
    expect(save).not.toHaveBeenCalled();
  });

  it("says when the account has no access (403)", async () => {
    const { save } = setup({
      probe: vi.fn(async () => ({
        ok: false,
        reason: "unauthorized",
        status: 403,
      })),
    });
    await focusWindow();
    fireEvent.click(
      await screen.findByRole("button", { name: "Paste the copied key" }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The server recognizes this key, but the account has no access to this service. Ask whoever manages your account.",
    );
    expect(save).not.toHaveBeenCalled();
  });
});
