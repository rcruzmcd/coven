"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import type {
  RegistrationAnswers,
  RegistrationQuestion,
} from "@/lib/registration-questions";
import { AboutYouQuestions } from "./about-you-questions";
import { saveRegistrationFollowUpAction } from "./registration-follow-up-actions";
import { useAboutYouAnswers } from "./use-about-you-answers";

/**
 * The optional questions about the person, on both forms' success screen
 * (#2017). The registration is already complete, so this can be skipped or
 * abandoned, and a failure to save says nothing worse than that.
 */
export function RegistrationFollowUp({
  idPrefix,
  registrationId,
  profileQuestions,
  profileAnswers,
  preview = false,
}: {
  idPrefix: string;
  /** The registration just made, which is what ties the answers to it. */
  registrationId: string;
  profileQuestions: RegistrationQuestion[];
  /** A linked reader's own answers; left out for everyone else. */
  profileAnswers?: RegistrationAnswers;
  /** A staff preview (#1764): a test registration has no person to save to. */
  preview?: boolean;
}) {
  const about = useAboutYouAnswers(profileQuestions, profileAnswers);
  const [outcome, setOutcome] = useState<"saved" | "skipped" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const outcomeRef = useRef<HTMLParagraphElement>(null);

  // The button pressed is gone, so focus goes to what replaced it.
  useEffect(() => {
    if (outcome) outcomeRef.current?.focus();
  }, [outcome]);

  function handleSave() {
    setError(null);
    if (about.isEmpty) {
      setError("Answer a question first, or skip this.");
      return;
    }
    const problem = about.problem();
    if (problem) {
      setError(problem);
      return;
    }
    if (preview) {
      setOutcome("saved");
      return;
    }
    const formData = new FormData();
    about.setFields(formData);
    startTransition(async () => {
      const result = await saveRegistrationFollowUpAction(
        registrationId,
        formData,
      );
      if ("error" in result) setError(result.error);
      else setOutcome("saved");
    });
  }

  if (outcome) {
    return (
      <p
        ref={outcomeRef}
        tabIndex={-1}
        className="app-muted mt-6 text-sm outline-none"
      >
        {outcome === "skipped"
          ? "Skipped. You're all set."
          : preview
            ? "This is a test registration, so your answers were not saved."
            : "Thanks, your answers are saved."}
      </p>
    );
  }

  return (
    <form
      aria-labelledby={`${idPrefix}-follow-up-heading`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
      className="mt-6 border-t pt-6"
    >
      <h3
        id={`${idPrefix}-follow-up-heading`}
        className="text-base font-medium"
      >
        Tell us a little more
      </h3>
      <p className="app-muted mt-1 mb-5 text-sm">
        You&apos;re already registered, so you can skip this.
      </p>
      <FieldGroup>
        <AboutYouQuestions
          idPrefix={idPrefix}
          about={about}
          disabled={isPending}
        />
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <div className="flex justify-end gap-3">
          <Button
            type="button"
            variant="ghost"
            onClick={() => setOutcome("skipped")}
            disabled={isPending}
            focusableWhenDisabled
          >
            Skip
          </Button>
          <Button type="submit" disabled={isPending} focusableWhenDisabled>
            {isPending ? "Saving…" : "Save answers"}
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}
