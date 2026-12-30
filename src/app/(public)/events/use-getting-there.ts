import { useState } from "react";
import { writtenParagraphs } from "@/lib/event-carpools";
import {
  carpoolQuestionIds,
  isCarpoolChoice,
  RIDE,
  travelSummaryRows,
  withTravelAnswer,
  type CarpoolQuestion,
  type TravelChoice,
} from "@/lib/getting-there";
import {
  newRideDraft,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";
import {
  answerSummaryRows,
  offeredOptions,
  type AnswerDraft,
  type RegistrationAnswers,
  type RegistrationQuestion,
} from "@/lib/registration-questions";
import type { RiderDetails } from "@/lib/ride-riders";

/**
 * The "Getting there" step's state (#2016), the same on both registration
 * forms. `asked` is whether there is a step at all: a ride on offer, or an open
 * carpool question.
 */
export function useGettingThere({
  rideOffer,
  carpool: named,
  questions,
  answerDraft,
  costNotice,
}: {
  rideOffer: RideOffer | null;
  carpool: CarpoolQuestion | null;
  questions: readonly RegistrationQuestion[];
  answerDraft: AnswerDraft;
  costNotice: readonly string[];
}) {
  const [choice, setChoice] = useState<TravelChoice>("");
  // Kept while they try another choice, so coming back finds it filled in.
  const [rideDraft, setRide] = useState<RideDraft | null>(null);

  const question = questions.find(({ id }) => id === named?.questionId) ?? null;
  const carpool = question ? named : null;
  const carpoolOptions = question
    ? offeredOptions(question).filter(
        ({ id }) => id !== carpool?.ownWayOptionId,
      )
    : [];
  const questionIds = carpoolQuestionIds(questions, carpool);
  const ride = choice === RIDE ? rideDraft : null;
  // Beside an open carpool question the cost notice is for whoever picks one of
  // its options. Without one, it goes with the event's questions as before.
  const shownCostNotice = carpool && !isCarpoolChoice(choice) ? [] : costNotice;

  return {
    asked: rideOffer !== null || carpool !== null,
    carpool,
    carpoolHelp: question?.help ?? null,
    carpoolOptions,
    questionIds,
    choice,
    choose(next: TravelChoice, rider: Partial<RiderDetails>) {
      setChoice(next);
      if (next === RIDE && rideOffer && !rideDraft) {
        setRide(newRideDraft(rideOffer, rider));
      }
    },
    ride,
    setRide,
    answerDraft: withTravelAnswer(answerDraft, carpool, choice),
    costNotice: shownCostNotice,
    besideCarpool: writtenParagraphs(shownCostNotice).length > 0,
    /** The step's own rows, then its follow-up questions. */
    summaryRows: (answers: RegistrationAnswers) => [
      ...travelSummaryRows({ choice, offer: rideOffer, ride, carpoolOptions }),
      ...answerSummaryRows(
        questions,
        answers,
        ({ id }) => questionIds.has(id) && id !== carpool?.questionId,
      ),
    ],
  };
}

export type GettingThere = ReturnType<typeof useGettingThere>;
