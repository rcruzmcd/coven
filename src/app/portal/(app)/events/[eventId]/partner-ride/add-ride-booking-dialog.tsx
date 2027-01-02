"use client";

import { useState, useTransition } from "react";
import { RideRequestFields } from "@/components/partner-ride-fields";
import { runAction } from "@/components/portal/action-toast";
import { PortalFormPopup } from "@/components/portal/portal-form-surface";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";
import { Dialog } from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  rideEmailReceipt,
  rideFigures,
  waiverLinksReceipt,
  type EventRide,
} from "@/lib/partner-ride-bookings";
import {
  newRideDraft,
  rideRequestFrom,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";
import { ridersError } from "@/lib/ride-riders";
import type { RideWaiverSource } from "@/lib/ride-waiver";
import { addRideBookingAction } from "../../partner-ride-actions";

/** An active registrant with no seats on the ride. */
export type RideCandidate = {
  registrationId: string;
  name: string;
  partySize: number;
  hasEmail: boolean;
  /** For the first rider, who is usually the registrant. */
  email: string;
  phone: string;
};

/**
 * Seats for somebody who asked in person (#2005), or who paid before the event
 * had a ride. The registrant's own fields, without the payment deadline, which
 * staff may pass; the riders' can be left for the registrant to fill in.
 */
export function AddRideBookingDialog({
  eventId,
  ride,
  timezone,
  candidates,
  canEmail,
  onOpenChange,
  onSaved,
}: {
  eventId: string;
  ride: NonNullable<EventRide>;
  timezone: string;
  candidates: readonly RideCandidate[];
  /** Whether this reader may send mail, and the organization sends any. */
  canEmail: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const offer: RideOffer = {
    companyName: ride.companyName,
    pickupDetails: null,
    returnDetails: null,
    stops: ride.stops,
    waiverSource: ride.waiverSource,
    minorsAllowed: ride.minorsAllowed,
    pricePerSeat: ride.pricePerSeat,
    seatsLeft: rideFigures(ride).left,
    paymentDeadline: ride.paymentDeadline,
    deadlinePassed: false,
    timeZone: timezone,
    paymentMethods: ride.paymentMethods,
  };
  const [registrant, setRegistrant] = useState<RideCandidate | null>(null);
  const [draft, setDraft] = useState<RideDraft | null>(null);
  const [paid, setPaid] = useState(false);
  const [detailsLater, setDetailsLater] = useState(false);
  const [email, setEmail] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const offersEmail = canEmail && registrant?.hasEmail === true;

  const emailed = detailsLater
    ? "The request for details"
    : paid
      ? "The confirmation"
      : "The payment instructions";

  function choose(next: RideCandidate | null) {
    setRegistrant(next);
    setDraft(
      next &&
        newRideDraft(offer, {
          name: next.name,
          email: next.email,
          phone: next.phone,
        }),
    );
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!registrant || !draft) {
      setError("Choose who the seats are for.");
      return;
    }
    const request = rideRequestFrom(draft);
    const problem = detailsLater
      ? null
      : ridersError(request.riders, ride.stops);
    setError(problem);
    if (problem) return;
    startTransition(async () => {
      await runAction(
        () =>
          addRideBookingAction({
            eventId,
            registrationId: registrant.registrationId,
            request: detailsLater ? { ...request, riders: [] } : request,
            detailsLater,
            paid,
            email: offersEmail && email,
          }),
        {
          success: `Seats added for ${registrant.name}.`,
          description: ({ email: outcome, waivers }) => {
            if (!outcome) return undefined;
            const receipt = rideEmailReceipt(outcome, emailed);
            return waivers && waivers.sent + waivers.failed > 0
              ? `${receipt} ${waiverLinksReceipt(waivers)}`
              : receipt;
          },
          onError: setError,
          onSuccess: () => {
            onOpenChange(false);
            onSaved();
          },
        },
      );
    });
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <PortalFormPopup
        size="md"
        title="Add a booking"
        description="Holds seats for a registrant who asked in person or has already paid."
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="ride-add-registrant" required>
                Registrant
              </FieldLabel>
              <Combobox<RideCandidate>
                items={candidates}
                value={registrant}
                onValueChange={choose}
                itemToStringLabel={(candidate) => candidate.name}
                isItemEqualToValue={(a, b) =>
                  a.registrationId === b.registrationId
                }
              >
                <ComboboxInput
                  id="ride-add-registrant"
                  className="w-full"
                  placeholder="Search registrants"
                />
                <ComboboxContent>
                  <ComboboxEmpty>No matches.</ComboboxEmpty>
                  <ComboboxList>
                    {(candidate: RideCandidate) => (
                      <ComboboxItem
                        key={candidate.registrationId}
                        value={candidate}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span className="break-words">{candidate.name}</span>
                          <span className="app-muted text-xs">
                            Party of {candidate.partySize}
                          </span>
                        </span>
                      </ComboboxItem>
                    )}
                  </ComboboxList>
                </ComboboxContent>
              </Combobox>
              <FieldDescription>
                Registrants with no seats on this ride. Someone who hasn&apos;t
                registered needs to be added to the event first.
              </FieldDescription>
            </Field>
            {registrant && draft && (
              <>
                <CheckboxField
                  id="ride-add-paid"
                  label="They've already paid"
                  description={
                    paid
                      ? "Their seats are confirmed as soon as you add the booking."
                      : "Otherwise, confirm their payment from the list once it arrives."
                  }
                  checked={paid}
                  disabled={pending}
                  onChange={setPaid}
                />
                <CheckboxField
                  id="ride-add-details-later"
                  label="Ask them for the riders' details"
                  description={
                    ride.stops.length > 0
                      ? "For when you don't have everyone's name, email, phone and stop."
                      : "For when you don't have everyone's name, email and phone."
                  }
                  checked={detailsLater}
                  disabled={pending}
                  onChange={setDetailsLater}
                />
              </>
            )}
            {registrant && draft && (
              <RideRequestFields
                idPrefix="ride-add"
                offer={offer}
                draft={draft}
                onChange={setDraft}
                partySize={registrant.partySize}
                disabled={pending}
                paymentLabel={paid ? "How did they pay?" : "How will they pay?"}
                askRiders={!detailsLater}
              />
            )}
            {offersEmail && (
              <CheckboxField
                id="ride-add-email"
                label={
                  detailsLater
                    ? "Email them a link to fill in the details"
                    : paid
                      ? "Email them the confirmation"
                      : "Email them how to pay"
                }
                description={emailNote(ride.waiverSource, {
                  detailsLater,
                  paid,
                })}
                checked={email}
                disabled={pending}
                onChange={setEmail}
              />
            )}
            {registrant && detailsLater && !(offersEmail && email) && (
              <p className="app-muted text-sm">
                They won&apos;t be emailed. The booking shows Details missing
                until somebody fills them in with Edit riders.
              </p>
            )}
          </FieldGroup>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              Add booking
            </Button>
          </div>
        </form>
      </PortalFormPopup>
    </Dialog>
  );
}

/** What the email brings besides its name, or undefined for how to pay. */
function emailNote(
  source: RideWaiverSource,
  { detailsLater, paid }: { detailsLater: boolean; paid: boolean },
): string | undefined {
  if (detailsLater) {
    if (!paid) return "It also says how to pay.";
    switch (source) {
      case "organization":
        return "Once they save them, each rider who hasn't accepted your current waiver is emailed a link to it.";
      case "company":
        return "It also has the company's waiver link and instructions.";
      case "none":
        return undefined;
    }
  }
  if (!paid) return undefined;
  switch (source) {
    case "organization":
      return "Each rider who hasn't accepted your current waiver is emailed a link to it too.";
    case "company":
      return "With the company's waiver link and instructions.";
    case "none":
      return undefined;
  }
}

function CheckboxField({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Field orientation="horizontal">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-describedby={description ? `${id}-about` : undefined}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description && (
          <FieldDescription id={`${id}-about`}>{description}</FieldDescription>
        )}
      </FieldContent>
    </Field>
  );
}
