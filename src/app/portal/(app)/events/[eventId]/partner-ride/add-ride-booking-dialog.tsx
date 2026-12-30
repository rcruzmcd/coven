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
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import {
  rideEmailReceipt,
  rideFigures,
  type EventRide,
} from "@/lib/partner-ride-bookings";
import {
  newRideDraft,
  rideRequestFrom,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";
import { ridersError } from "@/lib/ride-riders";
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
 * Seats for somebody who asked in person (#2005). The registrant's own fields,
 * without the payment deadline, which staff may pass.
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
  const [email, setEmail] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const offersEmail = canEmail && registrant?.hasEmail === true;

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
    const problem = ridersError(request.riders, ride.stops);
    setError(problem);
    if (problem) return;
    startTransition(async () => {
      await runAction(
        () =>
          addRideBookingAction({
            eventId,
            registrationId: registrant.registrationId,
            request,
            email: offersEmail && email,
          }),
        {
          success: `Seats added for ${registrant.name}.`,
          description: (result) =>
            result.email
              ? rideEmailReceipt(result.email, "The payment instructions")
              : undefined,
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
        description="Holds seats for a registrant who asked in person. Confirm their payment from the list once it arrives."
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
              <RideRequestFields
                idPrefix="ride-add"
                offer={offer}
                draft={draft}
                onChange={setDraft}
                partySize={registrant.partySize}
                disabled={pending}
                paymentLabel="How will they pay?"
              />
            )}
            {offersEmail && (
              <Field orientation="horizontal">
                <Checkbox
                  id="ride-add-email"
                  checked={email}
                  disabled={pending}
                  onCheckedChange={(next) => setEmail(next === true)}
                />
                <FieldLabel htmlFor="ride-add-email">
                  Email them how to pay
                </FieldLabel>
              </Field>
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
