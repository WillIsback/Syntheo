import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";

import type {
  ExtraSlashCommand,
  SlashCommandConfig,
} from "@syntheo/editor/widgets";

// Menu « / » en Lingui (issue 756) : libellés traduits des commandes de
// l'éditeur, mots-clés français en plus des mots anglais.
export function useSlashCommandConfig(
  extra?: readonly ExtraSlashCommand[],
): SlashCommandConfig {
  const { t } = useLingui();
  return useMemo(
    () => ({
      heading: t`Commands`,
      text: {
        paragraph: { label: t`Text`, keywords: ["texte", "paragraphe"] },
        heading1: { label: t`Heading 1`, keywords: ["titre"] },
        heading2: { label: t`Heading 2`, keywords: ["titre", "sous-titre"] },
        heading3: { label: t`Heading 3`, keywords: ["titre"] },
        bulletList: { label: t`Bullet list`, keywords: ["liste", "puces"] },
        orderedList: {
          label: t`Numbered list`,
          keywords: ["liste", "numérotée"],
        },
        taskList: {
          label: t`Task list`,
          keywords: ["tâche", "case", "à faire"],
        },
        blockquote: { label: t`Quote`, keywords: ["citation"] },
        codeBlock: { label: t`Code block`, keywords: ["code"] },
        horizontalRule: {
          label: t`Divider`,
          keywords: ["séparateur", "ligne"],
        },
      },
      extra: extra ?? [],
    }),
    [extra, t],
  );
}
