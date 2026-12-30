"use client";

import type { ReactNode } from "react";
import { CarpoolCostNotice } from "@/components/carpool-cost-notice";
import { PartnerRideNotice } from "@/components/partner-ride-details";
import {
  RideOfferDetails,
  RideRequestFields,
} from "@/components/partner-ride-fields";
import { RegistrationQuestionsFields } from "@/components/registration-questions-fields";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { formatCurrency } from "@/lib/format";
import {
  CARPOOL_MAY_OPEN,
  OWN_WAY,
  OWN_WAY_LABEL,
  RIDE,
} from "@/lib/getting-there";
import { rideClosedReason, type RideOffer } from "@/lib/partner-ride-request";
import type {
  AnswerDraft,
  RegistrationQuestion,
} from "@/lib/registration-questions";
import type { RiderDetails } from "@/lib/ride-riders";
import type { GettingThere } from "./use-getting-there";

/**
 * The "Getting there" step (#2016): one choice between the partner ride, their
 * own way and the carpool options, then only what the choice needs. A full or
 * closed ride says so and can't be chosen; one already chosen when it filled
 * stays, so its entries are there to change.
 */
export function GettingThereFields({
  idPrefix,
  travel,
  rideOffer,
  rideNotice,
  carpoolMayOpen,
  questions,
  onAnswersChange,
  partySize,
  rider,
  disabled,
}: {
  idPrefix: string;
  travel: GettingThere;
  rideOffer: RideOffer | null;
  /** `events.partner_ride_notice`. */
  rideNotice: readonly string[];
  /** Carpool is closed on an event that organizes them, and may open later. */
  carpoolMayOpen: boolean;
  questions: readonly RegistrationQuestion[];
  onAnswersChange: (draft: AnswerDraft) => void;
  /** As typed; not a number yet while somebody is typing. */
  partySize: number;
  /** Who is registering: the first rider, until they say otherwise. */
  rider: Partial<RiderDetails>;
  disabled?: boolean;
}) {
  const { choice, ride } = travel;
  const rideClosed = rideOffer && rideClosedReason(rideOffer);

  const option = (value: string, label: ReactNode, hint?: string | null) => {
    const id = `${idPrefix}-travel-${value}`;
    return (
      <Field key={value} orientation="horizontal">
        {/* Native, so the form's own validation finds an unanswered group. */}
        <input
          type="radio"
          id={id}
          name={`${idPrefix}-travel`}
          value={value}
          required
          checked={choice === value}
          disabled={
            disabled || (value === RIDE && !!rideClosed && choice !== RIDE)
          }
          onChange={() => travel.choose(value, rider)}
          aria-describedby={hint ? `${id}-hint` : undefined}
          className="accent-primary mt-0.5 size-4 shrink-0"
        />
        <FieldContent>
          <FieldLabel htmlFor={id} className="font-normal">
            {label}
          </FieldLabel>
          {hint && (
            <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
          )}
        </FieldContent>
      </Field>
    );
  };

  return (
    <>
      <FieldSet>
        <FieldLegend variant="label">
          How will you get there?
          <span
            data-slot="field-required"
            aria-hidden="true"
            className="text-destructive ml-1"
          >
            *
          </span>
        </FieldLegend>
        {travel.carpoolHelp && (
          <FieldDescription>{travel.carpoolHelp}</FieldDescription>
        )}
        {rideOffer &&
          option(
            RIDE,
            `${rideOffer.companyName}, ${formatCurrency(rideOffer.pricePerSeat)} per seat`,
            rideClosed,
          )}
        {option(OWN_WAY, OWN_WAY_LABEL)}
        {travel.carpoolOptions.map(({ id, label, hint }) =>
          option(id, label, hint),
        )}
        {carpoolMayOpen && (
          <p className="app-muted text-sm">{CARPOOL_MAY_OPEN}</p>
        )}
      </FieldSet>
      {rideOffer && ride && (
        <FieldSet>
          <FieldLegend variant="label">
            Your ride with {rideOffer.companyName}
          </FieldLegend>
          <RideOfferDetails offer={rideOffer} showCompany={false} />
          <PartnerRideNotice
            paragraphs={rideNotice}
            ride={rideOffer}
            besideCarpool={travel.besideCarpool}
          />
          <RideRequestFields
            idPrefix={idPrefix}
            offer={rideOffer}
            draft={ride}
            onChange={travel.setRide}
            partySize={partySize}
            disabled={disabled}
          />
        </FieldSet>
      )}
      <RegistrationQuestionsFields
        idPrefix={idPrefix}
        questions={questions}
        draft={travel.answerDraft}
        onChange={onAnswersChange}
        include={({ id }) =>
          travel.questionIds.has(id) && id !== travel.carpool?.questionId
        }
        disabled={disabled}
      />
      {travel.carpool && <CarpoolCostNotice paragraphs={travel.costNotice} />}
    </>
  );
}
