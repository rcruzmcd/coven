"use client";

import { AttendedBeforeField } from "@/components/attended-before-field";
import { ProfileQuestionsFieldset } from "@/components/profile-questions-fieldset";
import type { AboutYouAnswers } from "./use-about-you-answers";

/**
 * The fields behind `useAboutYouAnswers`: on "About you" where the
 * organization keeps them on the form, and otherwise in the prompt after
 * registering (#2017).
 *
 * Asked of everyone in the same words, whatever the email matches: a question
 * only some people see answers "do you have a record of me?" (#1259).
 */
export function AboutYouQuestions({
  idPrefix,
  about,
  disabled,
}: {
  idPrefix: string;
  about: AboutYouAnswers;
  disabled?: boolean;
}) {
  return (
    <>
      <AttendedBeforeField
        id={`${idPrefix}-attended-before`}
        value={about.attendedBefore}
        onChange={about.setAttendedBefore}
        disabled={disabled}
      />
      <ProfileQuestionsFieldset
        idPrefix={idPrefix}
        questions={about.questions}
        draft={about.draft}
        onChange={about.setDraft}
        disabled={disabled}
        skippable
      />
    </>
  );
}
