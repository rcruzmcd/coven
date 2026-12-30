/**
 * How a registrant is getting to an event (#2016): the partner ride (#2004),
 * their own way, or an option of the event's carpool question. One choice on
 * the form, stored where each part always was -- a ride booking, and an answer
 * to an ordinary registration question (#1501).
 */
import { formatCurrency } from "@/lib/format";
import {
  rideRequestFrom,
  seatsText,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";
import type {
  AnswerDraft,
  RegistrationQuestion,
} from "@/lib/registration-questions";

export const OWN_WAY_LABEL = "I'll get there myself";

export const CARPOOL_MAY_OPEN =
  "Carpools aren't open for this event. If they open later, we may email you to ask if you'd like one.";

/**
 * The event's carpool question and its option for making their own way:
 * `events.carpool_question_id` and `carpool_own_way_option_id`.
 */
export type CarpoolQuestion = { questionId: string; ownWayOptionId: string };

/** An event's carpool columns, off `events` or `public_events`. */
export type EventCarpoolColumns = {
  carpools_enabled?: boolean | null;
  carpool_open?: boolean | null;
  carpool_question_id?: string | null;
  carpool_own_way_option_id?: string | null;
};

/** Null while carpool is closed, or where the event names no question. */
export function openCarpoolQuestion(
  event: EventCarpoolColumns,
): CarpoolQuestion | null {
  return event.carpool_open !== false &&
    event.carpool_question_id &&
    event.carpool_own_way_option_id
    ? {
        questionId: event.carpool_question_id,
        ownWayOptionId: event.carpool_own_way_option_id,
      }
    : null;
}

/** Whether registrants are being offered carpools, so told what they cost. */
export function offersCarpools(event: EventCarpoolColumns): boolean {
  return event.carpools_enabled === true && event.carpool_open !== false;
}

/**
 * The choice as the form holds it: `RIDE`, `OWN_WAY`, an option id of the
 * carpool question, or "" for none yet.
 */
export type TravelChoice = string;
export const RIDE = "ride";
export const OWN_WAY = "own";

export function isCarpoolChoice(choice: TravelChoice): boolean {
  return choice !== "" && choice !== RIDE && choice !== OWN_WAY;
}

/**
 * The carpool question and every question that can follow from it, which are
 * asked beside it rather than a step before the answer that reveals them.
 */
export function carpoolQuestionIds(
  questions: readonly RegistrationQuestion[],
  carpool: CarpoolQuestion | null,
): ReadonlySet<string> {
  const ids = new Set<string>();
  if (!carpool) return ids;
  // One pass: a condition names only earlier questions.
  for (const question of questions) {
    if (
      question.id === carpool.questionId ||
      question.show_if?.any.some((clause) => ids.has(clause.question_id))
    ) {
      ids.add(question.id);
    }
  }
  return ids;
}

/**
 * The answers with the carpool question answered from the choice. Somebody on
 * the ride is not carpooling, so they answer it as their own way too.
 */
export function withTravelAnswer(
  draft: AnswerDraft,
  carpool: CarpoolQuestion | null,
  choice: TravelChoice,
): AnswerDraft {
  if (!carpool || choice === "") return draft;
  return {
    ...draft,
    [carpool.questionId]: isCarpoolChoice(choice)
      ? choice
      : carpool.ownWayOptionId,
  };
}

/** The review step's rows: the choice and, on the ride, seats and what is due. */
export function travelSummaryRows({
  choice,
  offer,
  ride,
  carpoolOptions,
}: {
  choice: TravelChoice;
  offer: RideOffer | null;
  ride: RideDraft | null;
  carpoolOptions: readonly { id: string; label: string }[];
}): { label: string; value: string }[] {
  const label = "How";
  if (choice === "") return [];
  if (choice === OWN_WAY) return [{ label, value: OWN_WAY_LABEL }];
  if (choice === RIDE) {
    if (!offer || !ride) return [];
    const { seats, riders } = rideRequestFrom(ride);
    return [
      { label, value: offer.companyName },
      {
        label: "Seats",
        value: `${seatsText(seats)}: ${riders.map((rider) => rider.name).join(", ")}`,
      },
      {
        label: "Amount due",
        value: formatCurrency(seats * offer.pricePerSeat),
      },
    ];
  }
  const option = carpoolOptions.find(({ id }) => id === choice);
  return option ? [{ label, value: option.label }] : [];
}
