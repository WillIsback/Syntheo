import { Trans, useLingui } from "@lingui/react/macro";
import { platform } from "@tauri-apps/plugin-os";
import { useId } from "react";

// Écran 2 : la clé d'accès, ou « On ne m'a pas donné de clé ».

export function KeyStep({
  apiKey,
  noKey,
  onChangeKey,
  onChangeNoKey,
}: {
  apiKey: string;
  noKey: boolean;
  onChangeKey: (key: string) => void;
  onChangeNoKey: (noKey: boolean) => void;
}) {
  const { t } = useLingui();
  const keyId = useId();
  const hintId = useId();
  const noKeyId = useId();
  const windows = platform() === "windows";

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-base font-semibold">
        <Trans>Do you have an access key?</Trans>
      </h2>
      <label htmlFor={keyId} className="text-[13px] font-medium">
        <Trans>Key</Trans>
      </label>
      <input
        id={keyId}
        type="password"
        value={apiKey}
        disabled={noKey}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={hintId}
        onChange={(event) => onChangeKey(event.target.value)}
        className="border-input bg-background rounded-md border px-3 py-2 text-[13px] disabled:opacity-60"
      />
      <p id={hintId} className="text-muted-foreground text-[13px]">
        {windows
          ? t`A long string of letters and numbers, sometimes called an “API key” or a “token”. It stays on this computer, stored in the Windows vault.`
          : t`A long string of letters and numbers, sometimes called an “API key” or a “token”. It stays on this computer, stored in the system keychain.`}
      </p>
      <label htmlFor={noKeyId} className="flex items-center gap-2 text-[13px]">
        <input
          id={noKeyId}
          type="checkbox"
          checked={noKey}
          onChange={(event) => onChangeNoKey(event.target.checked)}
        />
        <Trans>I was not given a key</Trans>
      </label>
    </div>
  );
}
