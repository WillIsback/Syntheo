import { describe, expect, it } from "vitest";

import { meetingMemos } from "./enhance-memos";

const PREPARATION = "## Ordre du jour\n- budget\n- planning";

// Issue 972 : sans prise de notes pendant l'écoute (ou après un import), la
// note actuelle est la préparation ; elle ne doit partir qu'une fois.
describe("meetingMemos", () => {
  it("sends an untouched preparation only once", () => {
    const memos = meetingMemos({
      noteMarkdown: `${PREPARATION}\n`,
      memoMarkdown: PREPARATION,
      supplementalContext: "",
    });

    expect(memos).toEqual({ preMeetingMemo: PREPARATION, postMeetingMemo: "" });
  });

  it("ignores whitespace differences when comparing with the preparation", () => {
    const memos = meetingMemos({
      noteMarkdown: "## Ordre du jour\n\n- budget\n-   planning  ",
      memoMarkdown: PREPARATION,
      supplementalContext: "",
    });

    expect(memos.postMeetingMemo).toBe("");
  });

  it("keeps both sections when notes were added after the preparation", () => {
    const note = `${PREPARATION}\n\nDécision : budget validé`;
    const memos = meetingMemos({
      noteMarkdown: note,
      memoMarkdown: PREPARATION,
      supplementalContext: "",
    });

    expect(memos).toEqual({
      preMeetingMemo: PREPARATION,
      postMeetingMemo: note,
    });
  });

  it("still sends the meeting context alongside an untouched preparation", () => {
    const memos = meetingMemos({
      noteMarkdown: PREPARATION,
      memoMarkdown: PREPARATION,
      supplementalContext: "Meeting platform: Google Meet",
    });

    expect(memos).toEqual({
      preMeetingMemo: PREPARATION,
      postMeetingMemo: "Meeting platform: Google Meet",
    });
  });

  it("joins added notes and meeting context", () => {
    const memos = meetingMemos({
      noteMarkdown: "Décision : budget validé",
      memoMarkdown: PREPARATION,
      supplementalContext: "Meeting platform: Google Meet",
    });

    expect(memos.postMeetingMemo).toBe(
      "Décision : budget validé\n\nMeeting platform: Google Meet",
    );
  });

  it("keeps a note written without any preparation", () => {
    const memos = meetingMemos({
      noteMarkdown: "Notes prises en direct",
      memoMarkdown: "",
      supplementalContext: "",
    });

    expect(memos).toEqual({
      preMeetingMemo: "",
      postMeetingMemo: "Notes prises en direct",
    });
  });
});
