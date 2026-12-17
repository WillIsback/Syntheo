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
}: {
  noteMarkdown: string;
  memoMarkdown: string;
  supplementalContext: string;
}): { preMeetingMemo: string; postMeetingMemo: string } {
  const untouched =
    normalize(memoMarkdown) !== "" &&
    normalize(noteMarkdown) === normalize(memoMarkdown);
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
