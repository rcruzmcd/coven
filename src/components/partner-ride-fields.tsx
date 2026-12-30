"use client";

import {
  PartnerRideNotice,
  RideLines,
} from "@/components/partner-ride-details";
import { RideRiderFields } from "@/components/ride-rider-fields";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatCurrency } from "@/lib/format";
import { rideStopLabel, type RiderDetails } from "@/lib/ride-riders";
import {
  formatRideDeadline,
  maxRideSeats,
  newRideDraft,
  rideClosedReason,
  rideDraftSeats,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";

/** The ride on offer: company, pickup, price, seats left and deadline. */
export function RideOfferDetails({ offer }: { offer: RideOffer }) {
  return (
    <RideLines
      lines={[
        { label: "Company", value: offer.companyName },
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
}: {
  idPrefix: string;
  offer: RideOffer;
  draft: RideDraft;
  onChange: (draft: RideDraft) => void;
  partySize: number;
  disabled?: boolean;
  /** Staff adding a booking (#2005) are choosing for somebody else. */
  paymentLabel?: string;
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

/**
 * The ride on the registration form's "This event" step (#2004). Optional, and
 * off until ticked. Full or past its deadline it says so, and registering
 * carries on without it.
 */
export function PartnerRideFieldset({
  idPrefix,
  offer,
  notice,
  besideCarpool,
  draft,
  onChange,
  partySize,
  rider,
  disabled,
}: {
  idPrefix: string;
  offer: RideOffer;
  /** `events.partner_ride_notice`. */
  notice: readonly string[];
  /** Whether the carpool cost notice is on the form too. */
  besideCarpool: boolean;
  /** Null for no ride. */
  draft: RideDraft | null;
  onChange: (draft: RideDraft | null) => void;
  /** As typed; not a number yet while somebody is typing. */
  partySize: number;
  /** Who is registering: the first rider, until they say otherwise. */
  rider: Partial<RiderDetails>;
  disabled?: boolean;
}) {
  const closed = rideClosedReason(offer);
  return (
    <FieldSet>
      <FieldLegend variant="label">Ride with {offer.companyName}</FieldLegend>
      <RideOfferDetails offer={offer} />
      {closed && !draft ? (
        <p className="text-sm">{closed} You can still register.</p>
      ) : (
        <>
          <PartnerRideNotice
            paragraphs={notice}
            ride={offer}
            besideCarpool={besideCarpool}
          />
          <Field orientation="horizontal">
            <Checkbox
              id={`${idPrefix}-ride`}
              checked={draft !== null}
              disabled={disabled}
              onCheckedChange={(next) =>
                onChange(next === true ? newRideDraft(offer, rider) : null)
              }
            />
            <FieldLabel htmlFor={`${idPrefix}-ride`}>
              Request seats on this ride
            </FieldLabel>
          </Field>
          {draft && (
            <RideRequestFields
              idPrefix={idPrefix}
              offer={offer}
              draft={draft}
              onChange={onChange}
              partySize={partySize}
              disabled={disabled}
            />
          )}
        </>
      )}
    </FieldSet>
  );
}
