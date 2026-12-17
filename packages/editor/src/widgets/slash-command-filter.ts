// Recherche du menu « / » : casse et accents ignorés, dans le libellé
// (traduit) et dans les mots-clés (anglais et traduits).
export type SlashCommandEntry = {
  id: string;
  label: string;
  keywords: readonly string[];
};

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function filterSlashCommands<T extends SlashCommandEntry>(
  query: string,
  entries: readonly T[],
): T[] {
  if (!query) return [...entries];
  const q = fold(query);
  return entries.filter(
    (entry) =>
      fold(entry.label).includes(q) ||
      entry.keywords.some((keyword) => fold(keyword).includes(q)),
  );
}
