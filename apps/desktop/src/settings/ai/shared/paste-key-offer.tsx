import { Trans, useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { readText } from "@tauri-apps/plugin-clipboard-manager";
import { useEffect, useState } from "react";

import { probeServer, type ServerProbeResult } from "./connection-test";

import { describeCheckFailure } from "~/settings/ai/wizard/check-messages";
import { setAiProvider } from "~/settings/providers";

// Collage facilité de la clé (issue 920). Au retour dans la fenêtre (après
// un passage au navigateur), sur un serveur sans clé ou à la clé refusée :
// si le presse-papiers contient une clé « sk-… », la carte propose de la
// coller. Le presse-papiers n'est lu qu'à ce moment-là, puis relu au clic ;
// rien n'est gardé. La clé est vérifiée avant d'être enregistrée.

const KEY_PATTERN = /^sk-[A-Za-z0-9._-]{20,4096}$/;

export function looksLikeKey(text: string): boolean {
  return KEY_PATTERN.test(text.trim());
}

type Probe = (apiKey: string) => Promise<ServerProbeResult | { ok: true }>;

const BUTTON =
  "border-border hover:bg-muted rounded-md border px-2.5 py-1 text-[13px]";
const PRIMARY =
  "bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-[13px] font-medium";

export function PasteKeyOffer({
  kind,
  providerId,
  baseUrl,
  eligible,
}: {
  kind: "stt" | "llm";
  providerId: string;
  baseUrl: string;
  eligible: boolean;
}) {
  const queryClient = useQueryClient();
  return (
    <PasteKeyOfferView
      kind={kind}
      baseUrl={baseUrl}
      eligible={eligible}
      readClipboard={readText}
      probe={(apiKey) => probeServer({ type: kind, baseUrl, apiKey })}
      // Même chemin d'écriture que le formulaire et l'assistant (issue 897).
      save={async (apiKey) => {
        await setAiProvider(kind, providerId, { api_key: apiKey });
        await queryClient.invalidateQueries({
          queryKey: ["ai-provider-api-keys", kind],
        });
      }}
    />
  );
}

export function PasteKeyOfferView({
  baseUrl,
  eligible,
  readClipboard,
  probe,
  save,
}: {
  kind: "stt" | "llm";
  baseUrl: string;
  eligible: boolean;
  readClipboard: () => Promise<string | null>;
  probe: Probe;
  save: (apiKey: string) => Promise<void>;
}) {
  const { t } = useLingui();
  const [offered, setOffered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<
    { ok: true } | { ok: false; text: string } | null
  >(null);

  useEffect(() => {
    if (!eligible) {
      setOffered(false);
      return;
    }
    const onFocus = () => {
      void readClipboard()
        .then((text) => setOffered(!!text && looksLikeKey(text)))
        .catch(() => setOffered(false));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [eligible, readClipboard]);

  const paste = async () => {
    setBusy(true);
    setResult(null);
    try {
      const text = (await readClipboard().catch(() => null))?.trim() ?? "";
      if (!looksLikeKey(text)) {
        setOffered(false);
        return;
      }
      const probed = await probe(text);
      if (!probed.ok) {
        setResult({ ok: false, text: refusalText(probed) });
        return;
      }
      await save(text);
      setOffered(false);
      setResult({ ok: true });
    } catch {
      setResult({
        ok: false,
        text: t`The key could not be saved. Try again, or paste it with “Edit”.`,
      });
    } finally {
      setBusy(false);
    }
  };

  const refusalText = (
    failure: Extract<ServerProbeResult, { ok: false }>,
  ): string => {
    if (failure.reason === "unauthorized" && failure.status === 403) {
      return t`The server recognizes this key, but the account has no access to this service. Ask whoever manages your account.`;
    }
    let host = baseUrl;
    try {
      host = new URL(baseUrl).host;
    } catch {
      // Adresse illisible : on la cite telle quelle.
    }
    return describeCheckFailure({ status: "server_failed", failure }, host)
      .text;
  };

  return (
    <>
      {offered ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={PRIMARY}
            disabled={busy}
            onClick={() => void paste()}
          >
            <Trans>Paste the copied key</Trans>
          </button>
          <button
            type="button"
            className={BUTTON}
            disabled={busy}
            onClick={() => setOffered(false)}
          >
            <Trans>Not now</Trans>
          </button>
        </div>
      ) : null}
      {result?.ok ? (
        <p role="status" className="text-[13px]">
          <Trans>Key saved: the server accepts it.</Trans>
        </p>
      ) : result ? (
        <p role="alert" className="text-alert-foreground text-[13px]">
          {result.text}
        </p>
      ) : null}
    </>
  );
}
