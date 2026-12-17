import type { EditorView } from "prosemirror-view";
import { type ComponentType, createContext, useContext } from "react";

// Textes et entrées du menu « / » fournis par l'application (issue 756) :
// l'éditeur n'a pas de catalogue de traduction ; l'application passe ses
// libellés Lingui et ajoute ses commandes (« Dessin »).
export type SlashCommandText = {
  label: string;
  keywords?: readonly string[];
};

export type ExtraSlashCommand = {
  id: string;
  label: string;
  keywords: readonly string[];
  icon: ComponentType<{ className?: string }>;
  /** Badge court à droite du libellé (« nouveau »). */
  badge?: string;
  /** Le texte « /… » est déjà retiré quand l'action est appelée. */
  run: (view: EditorView) => void;
};

export type SlashCommandConfig = {
  heading?: string;
  text?: Partial<Record<string, SlashCommandText>>;
  extra?: readonly ExtraSlashCommand[];
};

export const SlashCommandContext = createContext<SlashCommandConfig | null>(
  null,
);

export function useSlashCommandConfig() {
  return useContext(SlashCommandContext);
}
