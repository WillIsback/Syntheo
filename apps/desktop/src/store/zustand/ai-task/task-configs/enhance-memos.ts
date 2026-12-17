const normalize = (markdown: string) => markdown.replace(/\s+/g, " ").trim();

/**
 * Notes envoyées à la synthèse. `memoMarkdown` est la préparation, figée au
 * début de l'écoute ou de l'import ; `noteMarkdown` est la note actuelle.
 * Sans rien d'ajouté depuis, la note est la préparation : elle ne part qu'une
 * fois, sous « Pre-Meeting Notes » (issue 972). Le contexte de la réunion
 * (apps, discussion) part toujours.
 */
export function meetingMemos({
  noteMarkdown,
  memoMarkdown,
  supplementalContext,
  comparableNote = noteMarkdown,
}: {
  noteMarkdown: string;
  memoMarkdown: string;
  supplementalContext: string;
  /**
   * La note rendue comme la préparation (croquis décrits) : dans
   * `noteMarkdown`, le repère d'un croquis déjà décrit par la préparation
   * renvoie à elle (QA 0.10.0-12), le texte diffère sans que la note ait
   * changé.
   */
  comparableNote?: string;
}): { preMeetingMemo: string; postMeetingMemo: string } {
  const untouched =
    normalize(memoMarkdown) !== "" &&
    normalize(comparableNote) === normalize(memoMarkdown);
  const meetingNotes = untouched ? "" : noteMarkdown;
  return {
    preMeetingMemo: memoMarkdown,
    postMeetingMemo: supplementalContext
      ? [meetingNotes, supplementalContext]
          .filter((value) => value.trim())
          .join("\n\n")
      : meetingNotes,
  };
}
