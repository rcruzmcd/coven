"use client";

import { RideLines } from "@/components/partner-ride-details";
import { RideRiderFields } from "@/components/ride-rider-fields";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency } from "@/lib/format";
import { rideStopLabel } from "@/lib/ride-riders";
import {
  formatRideDeadline,
  maxRideSeats,
  rideDraftSeats,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";

/** The ride on offer: company, pickup, price, seats left and deadline. */
export function RideOfferDetails({
  offer,
  showCompany = true,
}: {
  offer: RideOffer;
  /** False under a heading that already names it (#2016). */
  showCompany?: boolean;
}) {
  return (
    <RideLines
      lines={[
        ...(showCompany
          ? [{ label: "Company", value: offer.companyName }]
          : []),
        ...(offer.pickupDetails
          ? [{ label: "Pickup", value: offer.pickupDetails }]
          : []),
        ...(offer.returnDetails
          ? [{ label: "Return", value: offer.returnDetails }]
          : []),
        ...(offer.stops.length > 0
          ? [
              {
                label: "Stops",
                value: offer.stops
                  .map((stop) => rideStopLabel(stop, offer.timeZone))
                  .join("\n"),
              },
            ]
          : []),
        {
          label: "Price",
          value: `${formatCurrency(offer.pricePerSeat)} per seat`,
        },
        { label: "Seats left", value: String(offer.seatsLeft) },
        {
          label: "Pay by",
          value: formatRideDeadline(offer.paymentDeadline, offer.timeZone),
        },
      ]}
    />
  );
}

/** How many seats, who is in them, and how they will be paid for. */
export function RideRequestFields({
  idPrefix,
  offer,
  draft,
  onChange,
  partySize,
  disabled,
  paymentLabel = "How will you pay?",
  askRiders = true,
}: {
  idPrefix: string;
  offer: RideOffer;
  draft: RideDraft;
  onChange: (draft: RideDraft) => void;
  partySize: number;
  disabled?: boolean;
  /** Staff adding a booking (#2005) are choosing for somebody else. */
  paymentLabel?: string;
  /** False where the riders' details are to come later. */
  askRiders?: boolean;
}) {
  const max = maxRideSeats(offer, partySize);
  const seats = rideDraftSeats(draft, max);

  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-ride-seats`} required>
          Ride seats
        </FieldLabel>
        <Input
          id={`${idPrefix}-ride-seats`}
          type="number"
          inputMode="numeric"
          min={1}
          max={max}
          step={1}
          required
          disabled={disabled}
          value={draft.seats}
          onChange={(event) =>
            onChange({ ...draft, seats: event.target.value })
          }
        />
        <FieldDescription>
          Up to {max}
          {seats > 0
            ? `. Total: ${formatCurrency(seats * offer.pricePerSeat)}.`
            : "."}
        </FieldDescription>
      </Field>
      {askRiders && (
        <RideRiderFields
          idPrefix={`${idPrefix}-ride`}
          riders={draft.riders}
          seats={seats}
          onChange={(riders) => onChange({ ...draft, riders })}
          stops={offer.stops}
          timeZone={offer.timeZone}
          companyName={offer.companyName}
          minorsAllowed={offer.minorsAllowed}
          disabled={disabled}
        />
      )}
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-ride-payment`} required>
          {paymentLabel}
        </FieldLabel>
        <Select
          value={draft.paymentMethod || null}
          required
          disabled={disabled}
          onValueChange={(next) =>
            onChange({ ...draft, paymentMethod: String(next ?? "") })
          }
        >
          <SelectTrigger id={`${idPrefix}-ride-payment`} className="w-full">
            <SelectValue placeholder="Choose one" />
          </SelectTrigger>
          <SelectContent>
            {offer.paymentMethods.map((method) => (
              <SelectItem key={method.key} value={method.key}>
                {method.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </>
  );
}
