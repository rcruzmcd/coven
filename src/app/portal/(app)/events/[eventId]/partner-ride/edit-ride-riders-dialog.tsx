"use client";

import { useState, useTransition } from "react";
import { RideRiderFields } from "@/components/ride-rider-fields";
import { runAction } from "@/components/portal/action-toast";
import { PortalFormPopup } from "@/components/portal/portal-form-surface";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FieldGroup } from "@/components/ui/field";
import type { EventRide, StaffRideBooking } from "@/lib/partner-ride-bookings";
import { riderDraft, ridersError, ridersFrom } from "@/lib/ride-riders";
import { updateBookingRidersAction } from "../../partner-ride-actions";

/** Staff completing or correcting who is on a booking (#2015). */
export function EditRideRidersDialog({
  eventId,
  booking,
  ride,
  timezone,
  onOpenChange,
  onSaved,
}: {
  eventId: string;
  booking: StaffRideBooking;
  ride: NonNullable<EventRide>;
  timezone: string;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const [riders, setRiders] = useState(() => booking.riders.map(riderDraft));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const sent = ridersFrom(riders, booking.riders.length);
    const problem = ridersError(sent, ride.stops);
    setError(problem);
    if (problem) return;
    startTransition(async () => {
      await runAction(
        () =>
          updateBookingRidersAction({
            eventId,
            bookingId: booking.id,
            riders: sent,
          }),
        {
          success: `${booking.name}'s riders are saved.`,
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
        title={`Edit ${booking.name}'s riders`}
        description={
          ride.waiverSource === "organization"
            ? "A new name or email address gets a new waiver link once the payment is confirmed. Changing the name of somebody who accepted the waiver clears it, so the new rider is asked."
            : "Nobody is emailed about a change here."
        }
      >
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <FieldGroup>
            <RideRiderFields
              idPrefix="ride-edit"
              riders={riders}
              seats={booking.riders.length}
              onChange={setRiders}
              stops={ride.stops}
              timeZone={timezone}
              companyName={ride.companyName}
              minorsAllowed={ride.minorsAllowed}
              disabled={pending}
            />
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
              Save riders
            </Button>
          </div>
        </form>
      </PortalFormPopup>
    </Dialog>
  );
}
