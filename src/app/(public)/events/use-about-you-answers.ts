"use client";

import { useState } from "react";
import {
  PROFILE_ANSWERS_FIELD,
  profileAnswersError,
} from "@/lib/person-questions";
import {
  answerSummaryRows,
  answersToDraft,
  draftToAnswers,
  setAnswersField,
  type AnswerDraft,
  type RegistrationAnswers,
  type RegistrationQuestion,
} from "@/lib/registration-questions";
import { attendedBeforeRows } from "./registration-summary";

/**
 * The optional questions about the person (#2017): "Have you been to one of
 * our events before?" (#1259) and the organization's profile questions
 * (#1744). Held here so both registration forms and the prompt after them ask,
 * check and send them the same way.
 *
 * `stored` is a linked reader's own answers. Everyone else starts blank: a
 * prefilled answer would say the organization has a record of them.
 */
export function useAboutYouAnswers(
  questions: RegistrationQuestion[],
  stored: RegistrationAnswers = {},
) {
  // Never seeded, even for a linked reader: it is what they say about
  // themselves, not a copy of the check-in history.
  const [attendedBefore, setAttendedBefore] = useState("");
  const [draft, setDraft] = useState<AnswerDraft>(() =>
    answersToDraft(questions, stored),
  );
  const answers = draftToAnswers(questions, draft);

  return {
    questions,
    attendedBefore,
    setAttendedBefore,
    draft,
    setDraft,
    isEmpty: attendedBefore === "" && Object.keys(answers).length === 0,
    /** What is wrong with the answers, or null. Answering nothing is fine. */
    problem: () => profileAnswersError(questions, answers)?.message ?? null,
    setFields(formData: FormData) {
      formData.set("attendedBefore", attendedBefore);
      if (questions.length > 0) {
        setAnswersField(formData, answers, PROFILE_ANSWERS_FIELD);
      }
    },
    summaryRows: () => [
      ...attendedBeforeRows(attendedBefore),
      ...answerSummaryRows(questions, answers),
    ],
  };
}

export type AboutYouAnswers = ReturnType<typeof useAboutYouAnswers>;
