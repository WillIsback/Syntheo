import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  values: {} as Record<string, string>,
  setSettingValues: vi.fn(async (values: Record<string, string>) => {
    Object.assign(mocks.values, values);
  }),
  execute: vi.fn(),
  subscribe: vi.fn(async () => async () => undefined),
  warning: vi.fn(),
  dismiss: vi.fn(),
  openNew: vi.fn(),
  onDeviceStatus: vi.fn(async () => ({ allowed: true })),
}));

// Lecture des réglages réelle (parseSettingRows) ; seule l'écriture et la
// base sont simulées.
vi.mock("~/settings/queries", async () => {
  const parse = await import("~/settings/queries-parse");
  return {
    parseSettingRows: parse.parseSettingRows,
    SETTING_ROWS_SQL: "SETTING_ROWS_SQL",
    getStoredSettingValues: async () => ({
      values: mocks.values,
      hasValues: new Set(Object.keys(mocks.values)),
    }),
    setSettingValues: mocks.setSettingValues,
  };
});
vi.mock("~/db", () => ({
  liveQueryClient: { execute: mocks.execute, subscribe: mocks.subscribe },
}));
vi.mock("@syntheo/ui/components/ui/toast", () => ({
  toast: { warning: mocks.warning, dismiss: mocks.dismiss },
}));
vi.mock("~/store/zustand/tabs", () => ({
  useTabs: { getState: () => ({ openNew: mocks.openNew }) },
}));
vi.mock("@syntheo/plugin-store2", () => ({ commands: {} }));
vi.mock("~/stt/on-device", () => ({
  loadOnDeviceStatus: mocks.onDeviceStatus,
}));

import {
  activeServerUrls,
  confirmCleartextUrl,
  createCleartextPromptTracker,
  parseConfirmedCleartextUrls,
  unconfirmedCleartextUrls,
  watchCleartextServerUrls,
} from "./cleartext-confirmations";

import {
  LEGACY_SETTINGS_ID,
  providerStorageId,
} from "~/settings/providers-storage";
import type { SettingValues } from "~/settings/schema";

const STT_HTTP = "http://192.168.1.87:8000/v1";
const STT_HTTPS = "https://asr.exemple.test/v1";
const LLM_HTTP = "http://10.0.0.5:8080/v1";
const LLM_HTTPS = "https://llm.exemple.test/v1";

const provider = (type: "stt" | "llm", id: string, baseUrl: string) => ({
  id: providerStorageId(type, id),
  value_json: JSON.stringify({ type, base_url: baseUrl, api_key: "" }),
});

const setting = (id: string, value: unknown, source_rank = 0) => ({
  id,
  value_json: JSON.stringify(value),
  source_rank,
});

const legacyDocument = (ai: Record<string, unknown>) => ({
  id: LEGACY_SETTINGS_ID,
  value_json: JSON.stringify({ ai }),
});

beforeEach(() => {
  for (const key of Object.keys(mocks.values)) delete mocks.values[key];
  vi.clearAllMocks();
});

describe("cleartext confirmations", () => {
  it("keeps a confirmation, once, in the unchanged setting format", async () => {
    await confirmCleartextUrl(` ${STT_HTTP} `);
    await confirmCleartextUrl(STT_HTTP);
    expect(mocks.setSettingValues).toHaveBeenCalledOnce();
    expect(mocks.values.cleartext_http_confirmed).toBe(
      JSON.stringify([STT_HTTP]),
    );
    expect(
      parseConfirmedCleartextUrls(mocks.values.cleartext_http_confirmed),
    ).toEqual(new Set([STT_HTTP]));
    expect(parseConfirmedCleartextUrls("pas du json")).toEqual(new Set());
  });
});

// Issue 823 : seule l'adresse du serveur qui sert déclenche l'avertissement.
describe("unconfirmedCleartextUrls", () => {
  const selected: SettingValues = {
    current_stt_provider: "nvidia",
    current_llm_provider: "custom",
  };

  it("ignores a remote http address saved for a provider not selected", () => {
    const rows = [
      provider("stt", "nvidia", STT_HTTPS),
      provider("stt", "openai", STT_HTTP),
      provider("llm", "custom", LLM_HTTPS),
      provider("llm", "openai", LLM_HTTP),
    ];
    expect(unconfirmedCleartextUrls(rows, selected, new Set())).toEqual([]);
  });

  it("lists the selected providers' remote http addresses, with their kind", () => {
    const rows = [
      provider("stt", "nvidia", STT_HTTP),
      provider("llm", "custom", LLM_HTTP),
    ];
    expect(unconfirmedCleartextUrls(rows, selected, new Set())).toEqual([
      { kind: "stt", url: STT_HTTP },
      { kind: "llm", url: LLM_HTTP },
    ]);
    expect(
      unconfirmedCleartextUrls(rows, selected, new Set([LLM_HTTP])),
    ).toEqual([{ kind: "stt", url: STT_HTTP }]);
  });

  it("never lists a local or https address", () => {
    const rows = [
      provider("stt", "nvidia", "http://localhost:9000"),
      provider("llm", "custom", LLM_HTTPS),
    ];
    expect(unconfirmedCleartextUrls(rows, selected, new Set())).toEqual([]);
  });

  it("ignores the transcription server while « On this computer » is chosen", () => {
    const rows = [
      provider("stt", "nvidia", STT_HTTP),
      provider("llm", "custom", LLM_HTTPS),
    ];
    expect(
      unconfirmedCleartextUrls(
        rows,
        { ...selected, stt_on_device: true },
        new Set(),
      ),
    ).toEqual([]);
    expect(
      unconfirmedCleartextUrls(
        rows,
        { ...selected, stt_on_device: false },
        new Set(),
      ),
    ).toEqual([{ kind: "stt", url: STT_HTTP }]);
  });

  it("ignores an http address left in the old settings document", () => {
    const rows = [
      // Ancien document : un autre fournisseur, et l'ancienne adresse du
      // fournisseur sélectionné, remplacée par une ligne récente.
      legacyDocument({
        stt: {
          openai: { base_url: STT_HTTP },
          nvidia: { base_url: "http://192.168.1.50:8000/v1" },
        },
        llm: { custom: { base_url: LLM_HTTP } },
      }),
      provider("stt", "nvidia", STT_HTTPS),
      provider("llm", "custom", LLM_HTTPS),
    ];
    expect(unconfirmedCleartextUrls(rows, selected, new Set())).toEqual([]);
  });

  // Écart signalé : sans ligne récente, la connexion lit encore l'adresse de
  // l'ancien document (parseAiProviders) ; c'est alors elle qui sert.
  it("lists the old document's address when it is the one the connection uses", () => {
    const rows = [legacyDocument({ llm: { custom: { base_url: LLM_HTTP } } })];
    expect(activeServerUrls(rows, selected)).toEqual([
      { kind: "llm", url: LLM_HTTP },
    ]);
  });

  // Comme resolveOnDeviceConnection : interdit par l'organisation, « Sur ce
  // poste » ne sert pas et l'écoute part au serveur.
  it("lists the transcription server when « On this computer » is forbidden", () => {
    const rows = [provider("stt", "nvidia", STT_HTTP)];
    const values = { ...selected, stt_on_device: true };
    expect(unconfirmedCleartextUrls(rows, values, new Set(), false)).toEqual([
      { kind: "stt", url: STT_HTTP },
    ]);
    expect(unconfirmedCleartextUrls(rows, values, new Set(), true)).toEqual([]);
    expect(
      unconfirmedCleartextUrls(rows, values, new Set(), undefined),
    ).toEqual([]);
  });

  // Fournisseur retiré ou inconnu : la connexion le refuse, il ne sert pas.
  it("ignores a selected provider the connection refuses", () => {
    const rows = [
      provider("stt", "deepgram", STT_HTTP),
      provider("llm", "ollama", LLM_HTTP),
    ];
    expect(
      unconfirmedCleartextUrls(
        rows,
        { current_stt_provider: "deepgram", current_llm_provider: "ollama" },
        new Set(),
      ),
    ).toEqual([]);
  });

  it("lists nothing without a selected provider", () => {
    const rows = [
      provider("stt", "nvidia", STT_HTTP),
      provider("llm", "custom", LLM_HTTP),
    ];
    expect(unconfirmedCleartextUrls(rows, {}, new Set())).toEqual([]);
  });
});

function promptsShown() {
  return mocks.warning.mock.calls.map(
    ([message, options]) =>
      [message, (options as { id: string }).id] as [string, string],
  );
}

describe("createCleartextPromptTracker", () => {
  const base = [
    setting("current_stt_provider", "nvidia"),
    setting("current_llm_provider", "custom"),
  ];

  // Case QA de l'issue : ancienne adresse http enregistrée, deux serveurs
  // sélectionnés en https.
  it("stays silent with an old http address and both selected servers in https", () => {
    const track = createCleartextPromptTracker();
    track([
      ...base,
      legacyDocument({ stt: { openai: { base_url: STT_HTTP } } }),
      provider("stt", "openai", STT_HTTP),
      provider("stt", "nvidia", STT_HTTPS),
      provider("llm", "custom", LLM_HTTPS),
      provider("llm", "openai", LLM_HTTP),
    ]);
    expect(mocks.warning).not.toHaveBeenCalled();
  });

  it("names the server the warning is about", () => {
    const track = createCleartextPromptTracker();
    track([
      ...base,
      provider("stt", "nvidia", STT_HTTP),
      provider("llm", "custom", LLM_HTTP),
    ]);
    const shown = promptsShown();
    expect(shown).toHaveLength(2);
    // Story 10 : sans jargon (ni « modèle de langage », ni HTTP, ni API).
    expect(shown[0]![0]).toBe(
      "Unencrypted connection to the transcription server 192.168.1.87:8000: the audio and the key travel in clear text on the network. Keep this address, or ask for its https:// version.",
    );
    expect(shown[1]![0]).toBe(
      "Unencrypted connection to the summary server 10.0.0.5:8080: your notes and the key travel in clear text on the network. Keep this address, or ask for its https:// version.",
    );
  });

  it("asks once, then again only when the http address becomes the one in use again", () => {
    const track = createCleartextPromptTracker();
    const http = [
      ...base,
      provider("stt", "openai", STT_HTTPS),
      provider("stt", "nvidia", STT_HTTP),
    ];
    track(http);
    track(http);
    expect(mocks.warning).toHaveBeenCalledOnce();
    const [[, id]] = promptsShown();

    // Autre fournisseur sélectionné, en https : la demande est retirée.
    track([
      setting("current_stt_provider", "openai"),
      setting("current_llm_provider", "custom"),
      ...http.slice(2),
    ]);
    expect(mocks.dismiss).toHaveBeenCalledWith(id);
    expect(mocks.warning).toHaveBeenCalledOnce();

    // Retour au fournisseur en http : la confirmation est redemandée.
    track(http);
    expect(mocks.warning).toHaveBeenCalledTimes(2);
  });

  it("asks when « On this computer » is unchecked, not while it is chosen", () => {
    const track = createCleartextPromptTracker();
    const rows = [...base, provider("stt", "nvidia", STT_HTTP)];
    track([...rows, setting("stt_on_device", true)]);
    expect(mocks.warning).not.toHaveBeenCalled();
    track([...rows, setting("stt_on_device", false)]);
    expect(mocks.warning).toHaveBeenCalledOnce();
  });

  it("reads the selection from synced preferences, provider addresses from app_settings only", () => {
    const track = createCleartextPromptTracker();
    track([
      setting("current_llm_provider", "custom", 1),
      // Une adresse de fournisseur n'est lue que dans app_settings.
      { ...provider("llm", "custom", LLM_HTTP), source_rank: 1 },
    ]);
    expect(mocks.warning).not.toHaveBeenCalled();
    track([
      setting("current_llm_provider", "custom", 1),
      provider("llm", "custom", LLM_HTTP),
    ]);
    expect(mocks.warning).toHaveBeenCalledOnce();
  });

  it("stops asking once the address is confirmed", async () => {
    const track = createCleartextPromptTracker();
    const rows = [...base, provider("llm", "custom", LLM_HTTP)];
    track(rows);
    const [, options] = mocks.warning.mock.calls[0] as [
      unknown,
      {
        action: { onClick: () => void };
        secondaryAction: { onClick: () => void };
      },
    ];
    options.secondaryAction.onClick();
    expect(mocks.openNew).toHaveBeenCalledWith({
      type: "settings",
      state: { tab: "intelligence" },
    });
    options.action.onClick();
    await vi.waitFor(() =>
      expect(mocks.values.cleartext_http_confirmed).toBeDefined(),
    );

    const confirmedRows = [
      ...rows,
      setting(
        "cleartext_http_confirmed",
        mocks.values.cleartext_http_confirmed,
      ),
    ];
    track(confirmedRows);
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.dismiss).toHaveBeenCalledWith(
      `cleartext-legacy:llm:${LLM_HTTP}`,
    );

    // Lancement suivant : l'adresse confirmée ne redemande rien.
    mocks.warning.mockClear();
    createCleartextPromptTracker()(confirmedRows);
    expect(mocks.warning).not.toHaveBeenCalled();
  });
});

describe("watchCleartextServerUrls", () => {
  it("reads the « On this computer » policy once at startup", async () => {
    mocks.onDeviceStatus.mockResolvedValueOnce({ allowed: false });
    mocks.execute.mockResolvedValue([
      setting("current_stt_provider", "nvidia"),
      setting("stt_on_device", true),
      provider("stt", "nvidia", STT_HTTP),
    ]);
    await watchCleartextServerUrls();
    expect(mocks.warning).toHaveBeenCalledOnce();
  });

  it("trusts the stored choice when the policy cannot be read", async () => {
    mocks.onDeviceStatus.mockRejectedValueOnce(new Error("indisponible"));
    mocks.execute.mockResolvedValue([
      setting("current_stt_provider", "nvidia"),
      setting("stt_on_device", true),
      provider("stt", "nvidia", STT_HTTP),
    ]);
    await watchCleartextServerUrls();
    expect(mocks.warning).not.toHaveBeenCalled();
  });

  it("checks at startup, then follows the settings", async () => {
    mocks.execute.mockResolvedValue([
      setting("current_stt_provider", "nvidia"),
      provider("stt", "nvidia", STT_HTTP),
    ]);
    await watchCleartextServerUrls();
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(mocks.subscribe).toHaveBeenCalledOnce();

    const [, , { onData }] = mocks.subscribe.mock.calls[0] as unknown as [
      string,
      unknown[],
      { onData: (rows: unknown[]) => void },
    ];
    // Première émission identique : pas de seconde demande.
    onData(await mocks.execute.mock.results[0]!.value);
    expect(mocks.warning).toHaveBeenCalledOnce();
  });
});
