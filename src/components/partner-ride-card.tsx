"use client";

import { useState, type FormEvent } from "react";
import {
  cancelRideAction,
  reportRidePaymentAction,
  requestRideAction,
  updateRideRidersAction,
  type RideTarget,
} from "@/app/(public)/events/ride-request-actions";
import {
  PartnerRideNotice,
  RideLines,
} from "@/components/partner-ride-details";
import {
  RideOfferDetails,
  RideRequestFields,
} from "@/components/partner-ride-fields";
import { RideRiderFields } from "@/components/ride-rider-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import {
  newRideDraft,
  RIDE_CARD_HEADING,
  rideBookingLines,
  rideClosedReason,
  RIDE_PAYMENT_NOTE,
  ridePaymentLines,
  rideRequestError,
  rideRequestFrom,
  rideStatusText,
  type RegistrantRide,
  type RideBooking,
  type RideOffer,
} from "@/lib/partner-ride-request";
import {
  riderDraft,
  riderIsIncomplete,
  ridersError,
  ridersFrom,
} from "@/lib/ride-riders";
import { rideWaiverAfterDetails } from "@/lib/ride-waiver";

/**
 * "Your ride" (#2004), on the answers link and `/my/registration/[id]`: how to
 * pay, where the payment stands, the company's waiver once it is confirmed,
 * and a way to ask for seats for somebody who registered without them.
 *
 * Each action refreshes the page, so what is shown is always the database's
 * answer rather than this component's guess at it.
 */
export function PartnerRideCard({
  target,
  ride,
  orgName,
  notice,
  besideCarpool = false,
}: {
  target: RideTarget;
  ride: RegistrantRide;
  orgName: string;
  /** `events.partner_ride_notice`. */
  notice: readonly string[];
  /** Whether the carpool cost notice is on the page too. */
  besideCarpool?: boolean;
}) {
  const { booking, offer } = ride;
  const live = booking && booking.status !== "cancelled";

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <h2 className="text-base font-medium">{RIDE_CARD_HEADING}</h2>
        {booking && (
          <p className="text-sm" role="status">
            {rideStatusText(booking.status, orgName)}
          </p>
        )}
        {live && (
          <Booking
            target={target}
            booking={booking}
            timeZone={ride.timeZone}
            orgName={orgName}
          />
        )}
        {!live && offer && (
          <Offer target={target} offer={offer} partySize={ride.partySize} />
        )}
        {booking?.status !== "confirmed" && (live ? booking : offer) && (
          <PartnerRideNotice
            paragraphs={notice}
            ride={(live ? booking : offer)!}
            besideCarpool={besideCarpool}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Booking({
  target,
  booking,
  timeZone,
  orgName,
}: {
  target: RideTarget;
  booking: RideBooking;
  timeZone: string;
  orgName: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();
  const confirmed = booking.status === "confirmed";

  return (
    <>
      <RideLines lines={rideBookingLines(booking, timeZone)} />
      {!booking.started && (
        <Riders target={target} booking={booking} timeZone={timeZone} />
      )}
      {confirmed ? (
        <Waiver booking={booking} orgName={orgName} />
      ) : (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">How to pay</h3>
          <RideLines
            lines={ridePaymentLines({
              amount: booking.amount,
              method: booking.paymentMethod,
              deadline: booking.paymentDeadline,
              timeZone,
            })}
          />
          {booking.paymentMethod.instructions && (
            <p className="text-sm whitespace-pre-line">
              {booking.paymentMethod.instructions}
            </p>
          )}
          <p className="text-sm">{RIDE_PAYMENT_NOTE}</p>
        </section>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {confirmed ? (
        <p className="app-muted text-sm">
          To change or cancel your ride, contact {orgName}.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          {booking.status === "requested" && (
            <Button
              type="button"
              disabled={isPending}
              onClick={() => {
                setError(null);
                run(() => reportRidePaymentAction(target), {
                  onError: setError,
                });
              }}
            >
              {isPending ? "Saving…" : "I've paid"}
            </Button>
          )}
          <CancelRideButton
            target={target}
            orgName={orgName}
            disabled={isPending}
          />
        </div>
      )}
    </>
  );
}

/**
 * Each rider's details and stop (#2015): open when something is missing, since
 * the company can't seat somebody it has no details for, and behind a button
 * otherwise.
 */
function Riders({
  target,
  booking,
  timeZone,
}: {
  target: RideTarget;
  booking: RideBooking;
  timeZone: string;
}) {
  const incomplete = booking.riders.some((rider) =>
    riderIsIncomplete(rider, booking.stops),
  );
  const [editing, setEditing] = useState(false);
  const [riders, setRiders] = useState(() => booking.riders.map(riderDraft));
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  if (!editing && !incomplete) {
    return (
      <Button
        type="button"
        variant="outline"
        className="w-fit"
        onClick={() => {
          setRiders(booking.riders.map(riderDraft));
          setError(null);
          setEditing(true);
        }}
      >
        Change riders or stops
      </Button>
    );
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const sent = ridersFrom(riders, booking.riders.length);
    const problem = ridersError(sent, booking.stops);
    setError(problem);
    if (problem) return;
    run(() => updateRideRidersAction(target, sent), {
      onError: setError,
      onSuccess: () => setEditing(false),
    });
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      <h3 className="text-sm font-medium">
        {incomplete ? "We still need your riders' details" : "Riders"}
      </h3>
      <FieldGroup>
        <RideRiderFields
          idPrefix="your-ride-edit"
          riders={riders}
          seats={booking.riders.length}
          onChange={setRiders}
          stops={booking.stops}
          timeZone={timeZone}
          companyName={booking.companyName}
          minorsAllowed={booking.minorsAllowed}
          lockStops={booking.deadlinePassed}
          disabled={isPending}
        />
      </FieldGroup>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={isPending}>
          {isPending ? "Saving…" : "Save riders"}
        </Button>
        {!incomplete && (
          <Button
            type="button"
            variant="outline"
            disabled={isPending}
            onClick={() => setEditing(false)}
          >
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

/** Only ever has a link on a confirmed booking: the read leaves it out before. */
function Waiver({
  booking,
  orgName,
}: {
  booking: RideBooking;
  orgName: string;
}) {
  if (booking.waiverSource === "none") return null;
  const own = booking.waiverSource === "organization";
  // Nobody has been sent a link while we don't know who they are.
  const detailsMissing = booking.riders.some((rider) =>
    riderIsIncomplete(rider, booking.stops),
  );
  const status = own
    ? { done: "Accepted", owing: "Not accepted yet" }
    : { done: "Waiver done", owing: "Waiver not marked done yet" };
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">
        {own ? `${orgName}'s waiver` : "The ride company's waiver"}
      </h3>
      <p className="text-sm">
        {own && detailsMissing
          ? rideWaiverAfterDetails(booking.waiverSource, booking.companyName)
          : own
            ? "Each rider has been emailed their own link to read and accept it before the trip. If somebody can't find theirs, check their email address above and contact us."
            : `Each rider needs to complete a waiver with ${booking.companyName} before the trip.`}
      </p>
      {booking.waiverInstructions && (
        <p className="text-sm whitespace-pre-line">
          {booking.waiverInstructions}
        </p>
      )}
      {booking.waiverUrl ? (
        <a
          href={booking.waiverUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonVariants({ className: "w-fit" })}
        >
          Open the waiver
        </a>
      ) : own ? null : (
        <p className="text-sm">{orgName} will send you the link.</p>
      )}
      <ul className="flex flex-col gap-1 text-sm">
        {booking.riders.map((rider, index) => (
          <li key={index} className="break-words">
            {rider.name ?? `Rider ${index + 1}`}{" "}
            <span className="app-muted">
              · {rider.waiverCompleted ? status.done : status.owing}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CancelRideButton({
  target,
  orgName,
  disabled,
}: {
  target: RideTarget;
  orgName: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!isPending) setOpen(next);
      }}
    >
      <AlertDialogTrigger
        render={<Button type="button" variant="outline" disabled={disabled} />}
      >
        Cancel ride
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel your ride?</AlertDialogTitle>
          <AlertDialogDescription>
            Your seats will be released. You&apos;ll still be registered for the
            event. If you&apos;ve already sent a payment, contact {orgName}{" "}
            about it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>
            Keep my ride
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={isPending}
            onClick={() => {
              setError(null);
              run(() => cancelRideAction(target), {
                onError: setError,
                onSuccess: () => setOpen(false),
              });
            }}
          >
            {isPending ? "Cancelling…" : "Cancel ride"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Offer({
  target,
  offer,
  partySize,
}: {
  target: RideTarget;
  offer: RideOffer;
  partySize: number;
}) {
  const [draft, setDraft] = useState(() => newRideDraft(offer));
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();
  const closed = rideClosedReason(offer);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const request = rideRequestFrom(draft);
    const problem = rideRequestError(request, offer, partySize);
    setError(problem);
    if (problem) return;
    run(() => requestRideAction(target, request), { onError: setError });
  }

  return (
    <>
      <RideOfferDetails offer={offer} />
      {closed ? (
        <p className="text-sm">{closed}</p>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <FieldGroup>
            <RideRequestFields
              idPrefix="your-ride"
              offer={offer}
              draft={draft}
              onChange={setDraft}
              partySize={partySize}
              disabled={isPending}
            />
          </FieldGroup>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Button type="submit" className="w-fit" disabled={isPending}>
            {isPending ? "Requesting…" : "Request seats"}
          </Button>
        </form>
      )}
    </>
  );
}
