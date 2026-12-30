"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Ban,
  HandCoins,
  Mail,
  MoreHorizontal,
  Search,
  Undo2,
  UserPen,
} from "lucide-react";
import { runAction } from "@/components/portal/action-toast";
import {
  PortalDataTable,
  type PortalDataTableColumn,
} from "@/components/portal/data-table";
import { EmptyState } from "@/components/portal/empty-state";
import { StatusBadge } from "@/components/portal/status-badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ViewerTime } from "@/components/viewer-time";
import { keepFocusOnRemoval } from "@/lib/focus-on-removal";
import { formatCurrency, formatInstantDate } from "@/lib/format";
import {
  filterRideBookings,
  isAwaitingPayment,
  parseRideFilter,
  RIDE_FILTERS,
  rideEmailReceipt,
  rideFigures,
  rideRefund,
  rideStatus,
  rideStopCounts,
  riderName,
  waiversDone,
  type EventRide,
  type RideFilter,
  type RideRefund,
  type StaffRideBooking,
} from "@/lib/partner-ride-bookings";
import type { RideWaiverSource } from "@/lib/ride-waiver";
import { RIDE_REMINDER_ERRORS } from "@/lib/ride-reminders";
import {
  cancelPaidRideAction,
  confirmRidePaymentAction,
  releaseRideSeatsAction,
  resendRideInstructionsAction,
  setRideRefundAction,
  setRiderWaiverAction,
  undoRideConfirmationAction,
} from "../../partner-ride-actions";
import { RideFigures, RideStopCounts } from "../../partner-ride-tab";
import { REGISTRANT_PARAM } from "../../registrant-detail-sheet";
import {
  AddRideBookingDialog,
  type RideCandidate,
} from "./add-ride-booking-dialog";
import { EditRideRidersDialog } from "./edit-ride-riders-dialog";
import { SendRideRemindersDialog } from "./send-ride-reminders-dialog";

const FILTER_PARAM = "show";
const STOP_PARAM = "stop";
const QUERY_PARAM = "q";

type Confirming = {
  kind:
    "confirm" | "undo" | "release" | "cancel" | "refunded" | "kept" | "reopen";
  booking: StaffRideBooking;
};

/** The choices that settle a refund, or take that back. */
const REFUND_OUTCOMES: Partial<Record<Confirming["kind"], RideRefund>> = {
  refunded: "refunded",
  kept: "kept",
  reopen: "due",
};

const REFUND_RECEIPTS: Record<RideRefund, string> = {
  refunded: "is marked refunded.",
  kept: "is marked as kept.",
  due: "is due a refund again.",
};

function registrantHref(eventId: string, registrationId: string): string {
  return `/portal/events/${encodeURIComponent(eventId)}/registrants?${REGISTRANT_PARAM}=${encodeURIComponent(registrationId)}`;
}

/** Why no booking can be added, or null while one can. */
function addBlockedReason(
  ride: NonNullable<EventRide>,
  candidates: readonly RideCandidate[],
): string | null {
  if (ride.paymentMethods.length === 0) {
    return "Bookings can't be added until the ride has a payment method.";
  }
  if (rideFigures(ride).left === 0) return "Every seat is held.";
  if (candidates.length === 0) {
    return "Every registrant already has seats, so there's nobody to add.";
  }
  return null;
}

/**
 * The partner ride's bookings (#2005), one row each. The data is read on the
 * server and handed in; every change refreshes the route. Writes are offered
 * at `events: manage` and gated again in each action and function behind it.
 */
export function RideBookings({
  eventId,
  eventName,
  startsAt,
  timezone,
  ride,
  candidates,
  canManage,
  canEmail,
  emailEnabled,
  eventOver,
}: {
  eventId: string;
  eventName: string;
  startsAt: string;
  timezone: string;
  ride: NonNullable<EventRide>;
  /** Registrants with no seats, for "Add a booking". */
  candidates: readonly RideCandidate[];
  canManage: boolean;
  /** Whether this reader may send a registrant an email themselves. */
  canEmail: boolean;
  /** The organization's outbound email switch. */
  emailEnabled: boolean;
  /** Ended or cancelled: nobody is reminded about its ride. */
  eventOver: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filter = parseRideFilter(searchParams.get(FILTER_PARAM));
  const stopCounts = rideStopCounts(ride);
  const stopParam = searchParams.get(STOP_PARAM);
  const stop = stopCounts.some(({ key }) => key === stopParam)
    ? stopParam
    : null;
  const urlQuery = searchParams.get(QUERY_PARAM) ?? "";

  // The box answers each keystroke; the URL follows, and re-seeds it on Back.
  const [query, setQuery] = useState(urlQuery);
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  if (urlQuery !== prevUrlQuery) {
    setPrevUrlQuery(urlQuery);
    setQuery(urlQuery);
  }
  const setParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(searchParams);
    if (value) params.set(key, value);
    else params.delete(key);
    const search = params.toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${search ? `?${search}` : ""}`,
    );
  };

  const { bookings, stops, waiverSource } = ride;
  const rows = useMemo(
    () => filterRideBookings(bookings, filter, query, stop),
    [bookings, filter, query, stop],
  );

  const refresh = useCallback(() => router.refresh(), [router]);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<StaffRideBooking | null>(null);
  const [reminding, setReminding] = useState(false);
  const addBlocked = addBlockedReason(ride, candidates);
  const remindBlocked = eventOver
    ? RIDE_REMINDER_ERRORS.EVENT_OVER
    : emailEnabled
      ? null
      : "Reminders can't be sent: outbound email is switched off.";

  function carryOut({ kind, booking }: Confirming) {
    const target = { eventId, bookingId: booking.id };
    const outcome = REFUND_OUTCOMES[kind];
    startTransition(async () => {
      if (outcome) {
        await runAction(() => setRideRefundAction({ ...target, outcome }), {
          success: `${booking.name}'s payment ${REFUND_RECEIPTS[outcome]}`,
          onSuccess: refresh,
        });
      } else if (kind === "cancel") {
        await runAction(() => cancelPaidRideAction(target), {
          success: `${booking.name}'s ride is cancelled.`,
          description: `${formatCurrency(booking.amount)} is due back to them.`,
          onSuccess: refresh,
        });
      } else if (kind === "confirm") {
        await runAction(() => confirmRidePaymentAction(target), {
          success: `${booking.name}'s payment is confirmed.`,
          description: ({ email, waivers }) =>
            !email
              ? "It was already confirmed, so nothing was sent."
              : waiverSource === "organization"
                ? waiverLinksReceipt(waivers)
                : rideEmailReceipt(
                    email,
                    waiverSource === "company"
                      ? "The waiver instructions"
                      : "The confirmation",
                  ),
          onSuccess: refresh,
        });
      } else if (kind === "undo") {
        await runAction(() => undoRideConfirmationAction(target), {
          success: `${booking.name}'s payment is no longer confirmed.`,
          onSuccess: refresh,
        });
      } else {
        await runAction(() => releaseRideSeatsAction(target), {
          success: `${booking.name}'s seats are released.`,
          onSuccess: refresh,
        });
      }
    });
  }

  const resend = useCallback(
    (booking: StaffRideBooking) =>
      startTransition(async () => {
        await runAction(
          () =>
            resendRideInstructionsAction({ eventId, bookingId: booking.id }),
          {
            success: `Instructions sent to ${booking.name}.`,
            onSuccess: refresh,
          },
        );
      }),
    [eventId, refresh],
  );

  const setWaiver = useCallback(
    (riderId: string, name: string, done: boolean) =>
      startTransition(async () => {
        await runAction(
          () => setRiderWaiverAction({ eventId, riderId, done }),
          {
            success: done
              ? `${name}'s waiver marked done.`
              : `${name}'s waiver marked not done.`,
            onSuccess: refresh,
          },
        );
      }),
    [eventId, refresh],
  );

  const columns = useMemo<PortalDataTableColumn<StaffRideBooking>[]>(
    () => [
      {
        key: "name",
        label: "Registrant",
        sortValue: (booking) => booking.name,
        cellClassName: "min-w-32 max-w-56 whitespace-normal",
        render: (booking) => (
          <Link
            href={registrantHref(eventId, booking.registrationId)}
            className="font-medium break-words hover:underline"
          >
            {booking.name}
          </Link>
        ),
      },
      {
        key: "riders",
        label: "Riders",
        sortValue: (booking) => booking.seats,
        hideBelow: "xl",
        cellClassName: "min-w-28 max-w-64 whitespace-normal",
        render: (booking) => (
          <span className="break-words">
            {booking.seats}:{" "}
            {booking.riders
              .map((rider, index) => {
                const at = stops.find(({ key }) => key === rider.stop);
                return `${riderName(rider, index)}${at ? ` (${at.label})` : ""}`;
              })
              .join(", ")}
          </span>
        ),
      },
      {
        key: "amount",
        label: "Amount",
        sortValue: (booking) => booking.amount,
        hideBelow: "lg",
        cellClassName: "tabular-nums",
        render: (booking) => formatCurrency(booking.amount),
      },
      {
        key: "method",
        label: "Method",
        sortValue: (booking) => booking.paymentMethod,
        hideBelow: "xl",
        cellClassName: "max-w-40 whitespace-normal break-words",
        render: (booking) => booking.paymentMethod,
      },
      {
        key: "reference",
        label: "Reference",
        sortValue: (booking) => booking.referenceCode,
        hideBelow: "xl",
        cellClassName: "font-mono text-xs whitespace-nowrap",
        render: (booking) => booking.referenceCode,
      },
      {
        key: "status",
        label: "Status",
        sortValue: (booking) => rideStatus(booking).label,
        cellClassName: "whitespace-normal",
        render: (booking) => <BookingStatus booking={booking} />,
      },
      ...(waiverSource === "none"
        ? []
        : [
            {
              key: "waivers",
              label:
                waiverSource === "organization"
                  ? "Waivers accepted"
                  : "Waivers done",
              sortValue: (booking: StaffRideBooking) =>
                booking.status === "confirmed" ? waiversDone(booking) : null,
              hideBelow: "lg",
              cellClassName: "min-w-32 max-w-64 whitespace-normal",
              render: (booking: StaffRideBooking) =>
                booking.status !== "confirmed" ? (
                  <span className="app-muted">—</span>
                ) : waiverSource === "organization" ? (
                  <Acceptances booking={booking} />
                ) : (
                  <ul className="flex flex-col gap-1">
                    {booking.riders.map((rider, index) => {
                      const name = riderName(rider, index);
                      return (
                        <li key={rider.id}>
                          <label
                            className="flex w-fit items-center gap-2"
                            title={
                              rider.waiverCompletedAt
                                ? `Marked ${formatInstantDate(rider.waiverCompletedAt)}${rider.waiverMarkedByName ? ` by ${rider.waiverMarkedByName}` : ""}`
                                : undefined
                            }
                          >
                            <Checkbox
                              checked={rider.waiverCompletedAt !== null}
                              disabled={!canManage || pending}
                              aria-label={`Waiver done for ${name}`}
                              onCheckedChange={(checked) =>
                                setWaiver(rider.id, name, checked === true)
                              }
                            />
                            <span className="break-words">{name}</span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                ),
            } satisfies PortalDataTableColumn<StaffRideBooking>,
          ]),
      ...(canManage
        ? [
            {
              key: "actions",
              label: "Actions",
              srOnlyLabel: true,
              headClassName: "w-0",
              cellClassName: "text-right",
              render: (booking: StaffRideBooking) => (
                <RowActions
                  booking={booking}
                  pending={pending}
                  canEmail={canEmail && emailEnabled}
                  onChoose={(kind) => setConfirming({ kind, booking })}
                  onResend={() => resend(booking)}
                  onEditRiders={() => setEditing(booking)}
                  ownWaiver={waiverSource === "organization"}
                />
              ),
            } satisfies PortalDataTableColumn<StaffRideBooking>,
          ]
        : []),
    ],
    [
      eventId,
      stops,
      waiverSource,
      canManage,
      canEmail,
      emailEnabled,
      pending,
      resend,
      setWaiver,
      setConfirming,
      setEditing,
    ],
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="w-fit">
            <h1 className="brand-display text-3xl font-semibold tracking-brand sm:text-4xl">
              Partner ride
            </h1>
            <div className="rainbow-accent mt-3 w-full" />
          </div>
          <p className="app-muted mt-1 text-sm break-words">
            {eventName} · <ViewerTime iso={startsAt} fallbackZone={timezone} />
          </p>
          <p className="app-muted text-sm break-words">
            {ride.companyName} · Pay by{" "}
            <ViewerTime iso={ride.paymentDeadline} fallbackZone={timezone} />
          </p>
        </div>
        {canManage && (
          <div className="flex flex-col gap-1 sm:items-end">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                disabled={addBlocked !== null}
                aria-describedby={addBlocked ? "ride-add-blocked" : undefined}
                onClick={() => setAdding(true)}
              >
                + Add a booking
              </Button>
              {canEmail && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={remindBlocked !== null}
                  aria-describedby={
                    remindBlocked ? "ride-remind-blocked" : undefined
                  }
                  onClick={() => setReminding(true)}
                >
                  Send reminders
                </Button>
              )}
              <Button
                variant="secondary"
                nativeButton={false}
                render={
                  <a
                    href={`/portal/events/${encodeURIComponent(eventId)}/partner-ride/export`}
                    download
                  />
                }
              >
                Download riders (CSV)
              </Button>
            </div>
            {addBlocked && (
              <p id="ride-add-blocked" className="app-muted text-xs">
                {addBlocked}
              </p>
            )}
            {canEmail && remindBlocked && (
              <p id="ride-remind-blocked" className="app-muted text-xs">
                {remindBlocked}
              </p>
            )}
          </div>
        )}
      </div>

      <RideFigures ride={ride} />
      <RideStopCounts ride={ride} />

      <section aria-labelledby="ride-bookings-heading" className="space-y-3">
        <h2 id="ride-bookings-heading" className="text-lg font-semibold">
          Bookings
        </h2>
        {bookings.length === 0 ? (
          <EmptyState
            title="No bookings yet"
            description="Registrants ask for seats while registering or from their registration link."
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-[1_1_16rem]">
                <Search className="app-muted pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  type="search"
                  aria-label="Search bookings"
                  placeholder="Search name, rider, or reference"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setParam(QUERY_PARAM, event.target.value);
                  }}
                  className="pl-8"
                />
              </div>
              <div
                role="group"
                aria-label="Filter bookings"
                className="flex flex-wrap gap-2"
              >
                {RIDE_FILTERS.filter(
                  ({ key }) => key !== "waiver" || waiverSource !== "none",
                ).map(({ key, label, matches }) => (
                  <FilterButton
                    key={key}
                    label={label}
                    count={bookings.filter(matches).length}
                    pressed={filter === key}
                    onPress={(next: RideFilter | null) =>
                      setParam(FILTER_PARAM, next)
                    }
                    filter={key}
                  />
                ))}
              </div>
              {stopCounts.length > 0 && (
                <div
                  role="group"
                  aria-label="Filter by stop"
                  className="flex flex-wrap gap-2"
                >
                  {stopCounts.map(({ key, label }) => (
                    <Button
                      key={key}
                      type="button"
                      size="sm"
                      variant={stop === key ? "secondary" : "outline"}
                      aria-pressed={stop === key}
                      onClick={() =>
                        setParam(STOP_PARAM, stop === key ? null : key)
                      }
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              )}
              <p
                role="status"
                className="app-muted ml-auto text-xs whitespace-nowrap"
              >
                {filter || stop || query.trim()
                  ? `Showing ${rows.length} of ${bookings.length}`
                  : `${bookings.length} ${bookings.length === 1 ? "booking" : "bookings"}`}
              </p>
            </div>
            <PortalDataTable
              columns={columns}
              rows={rows}
              getRowKey={(booking) => booking.id}
              emptyMessage="No bookings match. Clear the filter or search to see more."
            />
          </>
        )}
      </section>

      <ConfirmChange
        confirming={confirming}
        waiverSource={waiverSource}
        emailEnabled={emailEnabled}
        onClose={() => setConfirming(null)}
        onConfirm={carryOut}
      />
      {adding && (
        <AddRideBookingDialog
          eventId={eventId}
          ride={ride}
          timezone={timezone}
          candidates={candidates}
          canEmail={canEmail && emailEnabled}
          onOpenChange={setAdding}
          onSaved={refresh}
        />
      )}
      {editing && (
        <EditRideRidersDialog
          eventId={eventId}
          booking={editing}
          ride={ride}
          timezone={timezone}
          onOpenChange={(open) => {
            if (!open) setEditing(null);
          }}
          onSaved={refresh}
        />
      )}
      {reminding && (
        <SendRideRemindersDialog
          eventId={eventId}
          eventName={eventName}
          ride={ride}
          onOpenChange={setReminding}
          onSent={refresh}
        />
      )}
    </div>
  );
}

function FilterButton({
  filter,
  label,
  count,
  pressed,
  onPress,
}: {
  filter: RideFilter;
  label: string;
  count: number;
  pressed: boolean;
  /** The filter to show, or null to show every booking again. */
  onPress: (next: RideFilter | null) => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={pressed ? "secondary" : "outline"}
      aria-pressed={pressed}
      onClick={() => onPress(pressed ? null : filter)}
    >
      {label} ({count})
    </Button>
  );
}

/** Who last moved the money, and when. */
function statusTitle(booking: StaffRideBooking): string | undefined {
  const line = (verb: string, at: string | null, by: string | null) =>
    at ? `${verb} ${formatInstantDate(at)}${by ? ` by ${by}` : ""}` : undefined;
  if (booking.status === "confirmed") {
    return line("Confirmed", booking.confirmedAt, booking.confirmedByName);
  }
  return (
    line("Refunded", booking.refundedAt, booking.refundSettledByName) ??
    line("Kept", booking.refundKeptAt, booking.refundSettledByName)
  );
}

function BookingStatus({ booking }: { booking: StaffRideBooking }) {
  const { label, tone } = rideStatus(booking);
  return (
    <span className="flex flex-col items-start gap-1">
      <StatusBadge
        tone={tone}
        className="font-normal"
        title={statusTitle(booking)}
      >
        {label}
      </StatusBadge>
      {booking.pastDeadline && (
        <StatusBadge tone="danger" className="font-normal">
          Past deadline
        </StatusBadge>
      )}
      {booking.detailsMissing && (
        <StatusBadge tone="warning" className="font-normal">
          Details missing
        </StatusBadge>
      )}
      {rideRefund(booking) && (
        <span className="app-muted text-xs">Cancelled</span>
      )}
      {booking.status === "confirmed" && (
        <span className="app-muted text-xs">
          {booking.instructionsSentAt
            ? `Instructions sent ${formatInstantDate(booking.instructionsSentAt)}`
            : "Instructions not sent"}
        </span>
      )}
      {booking.status !== "cancelled" && booking.lastRemindedAt && (
        <span className="app-muted text-xs">
          Reminded {formatInstantDate(booking.lastRemindedAt)}
        </span>
      )}
    </span>
  );
}

function RowActions({
  booking,
  pending,
  canEmail,
  onChoose,
  onResend,
  onEditRiders,
  ownWaiver,
}: {
  booking: StaffRideBooking;
  pending: boolean;
  canEmail: boolean;
  onChoose: (kind: Confirming["kind"]) => void;
  onResend: () => void;
  onEditRiders: () => void;
  ownWaiver: boolean;
}) {
  if (booking.status === "cancelled") {
    return (
      <RefundActions booking={booking} pending={pending} onChoose={onChoose} />
    );
  }
  const awaiting = isAwaitingPayment(booking);
  // The riders have addresses of their own, whatever the registrant gave.
  const mayResend = canEmail && (booking.hasEmail || ownWaiver);
  return (
    <span className="flex items-center justify-end gap-1">
      {awaiting && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Confirm payment from ${booking.name}`}
          disabled={pending}
          focusableWhenDisabled
          // It goes once the payment is confirmed; focus stays on the row.
          ref={keepFocusOnRemoval}
          onClick={() => onChoose("confirm")}
        >
          Confirm<span className="max-sm:hidden"> payment</span>
        </Button>
      )}
      {!awaiting && !booking.instructionsSentAt && mayResend && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Resend instructions to ${booking.name}`}
          disabled={pending}
          focusableWhenDisabled
          ref={keepFocusOnRemoval}
          onClick={onResend}
        >
          Resend
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`More actions for ${booking.name}`}
              data-row-menu-trigger=""
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem disabled={pending} onClick={onEditRiders}>
            <UserPen /> Edit riders
          </DropdownMenuItem>
          {awaiting ? (
            <DropdownMenuItem
              variant="destructive"
              disabled={pending}
              onClick={() => onChoose("release")}
            >
              <Ban /> Release seats
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem
                disabled={pending || !mayResend}
                onClick={onResend}
              >
                <Mail />
                <span className="flex flex-col">
                  Resend instructions
                  {!mayResend && (
                    <span className="app-muted text-xs">
                      {booking.hasEmail
                        ? "Email is off, or isn't yours to send."
                        : "No email address on this registration."}
                    </span>
                  )}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={pending}
                onClick={() => onChoose("undo")}
              >
                <Undo2 /> Undo confirmation
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                disabled={pending}
                onClick={() => onChoose("cancel")}
              >
                <Ban /> Cancel ride
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** #2006. A cancelled booking has something left to do only if it was paid. */
function RefundActions({
  booking,
  pending,
  onChoose,
}: {
  booking: StaffRideBooking;
  pending: boolean;
  onChoose: (kind: Confirming["kind"]) => void;
}) {
  const refund = rideRefund(booking);
  if (!refund) return null;
  return (
    <span className="flex items-center justify-end gap-1">
      {refund === "due" && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={`Mark ${booking.name} refunded`}
          disabled={pending}
          focusableWhenDisabled
          ref={keepFocusOnRemoval}
          onClick={() => onChoose("refunded")}
        >
          <span className="max-sm:hidden">Mark </span>
          <span className="max-sm:capitalize">refunded</span>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`More actions for ${booking.name}`}
              data-row-menu-trigger=""
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {refund === "due" ? (
            <DropdownMenuItem
              disabled={pending}
              onClick={() => onChoose("kept")}
            >
              <HandCoins /> Not refunding
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              disabled={pending}
              onClick={() => onChoose("reopen")}
            >
              <Undo2 /> Mark refund due again
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

/** What confirming will send, and to whom. */
function confirmEmailNote(
  booking: StaffRideBooking,
  emailEnabled: boolean,
  waiverSource: RideWaiverSource,
): string {
  if (!emailEnabled) {
    return "Outbound email is switched off, so nothing will be sent.";
  }
  const own =
    waiverSource === "organization"
      ? "Each rider will be emailed their own link to accept your waiver. "
      : "";
  if (booking.instructionsSentAt) {
    return `${own}They were already emailed the confirmation, so it isn't sent again.`;
  }
  if (!booking.hasEmail) {
    return `${own}This registration has no email address, so the confirmation won't be sent.`;
  }
  return waiverSource === "company"
    ? "They'll be emailed the company's waiver link and instructions."
    : `${own}They'll be emailed a confirmation.`;
}

function waiverLinksReceipt({
  sent,
  failed,
}: {
  sent: number;
  failed: number;
}): string {
  if (failed > 0) {
    return "Some riders' waiver links could not be emailed. Use Resend instructions to try again.";
  }
  return sent > 0
    ? `${sent} ${sent === 1 ? "rider was" : "riders were"} emailed a link to accept your waiver.`
    : "No waiver links were sent. Check the Waivers accepted column for anybody still to accept.";
}

/** Who has accepted the organization's waiver: a record, not staff's to tick. */
function Acceptances({ booking }: { booking: StaffRideBooking }) {
  return (
    <ul className="flex flex-col gap-1">
      {booking.riders.map((rider, index) => (
        <li key={rider.id} className="break-words">
          {riderName(rider, index)}
          <span className="app-muted block text-xs">
            {rider.waiverCompletedAt
              ? `Accepted ${formatInstantDate(rider.waiverCompletedAt)}${rider.waiverGuardianName ? ` by ${rider.waiverGuardianName}, parent or guardian` : ""}`
              : rider.waiverLinkSentAt
                ? `Link sent ${formatInstantDate(rider.waiverLinkSentAt)}`
                : "Link not sent"}
          </span>
        </li>
      ))}
    </ul>
  );
}

function changeCopy(
  { kind, booking }: Confirming,
  emailEnabled: boolean,
  waiverSource: RideWaiverSource,
): { title: string; description: string; action: string } {
  const seats = `${booking.seats} ${booking.seats === 1 ? "seat" : "seats"}`;
  switch (kind) {
    case "confirm":
      return {
        title: `Confirm ${formatCurrency(booking.amount)} from ${booking.name}?`,
        description: `Check that it arrived by ${booking.paymentMethod} with the reference ${booking.referenceCode}. ${confirmEmailNote(
          booking,
          emailEnabled,
          waiverSource,
        )}`,
        action: "Confirm payment",
      };
    case "undo":
      return {
        title: `Undo ${booking.name}'s confirmation?`,
        description: `Their seats stay held, but the payment goes back to unconfirmed. ${
          booking.instructionsSentAt
            ? `The confirmation was emailed ${formatInstantDate(booking.instructionsSentAt)} and can't be taken back, so let them know.`
            : "The confirmation was never emailed."
        }`,
        action: "Undo confirmation",
      };
    case "release":
      return {
        title: `Release ${booking.name}'s ${seats}?`,
        description: `${booking.seats === 1 ? "The seat is" : "The seats are"} available to others right away. ${
          booking.status === "payment_reported"
            ? "They told you they've paid, so check that no payment arrived first. "
            : ""
        }They stay registered for the event, and aren't emailed about this.`,
        action: "Release seats",
      };
    case "cancel":
      return {
        title: `Cancel ${booking.name}'s ride?`,
        description: `${booking.seats === 1 ? "The seat is" : "The seats are"} available to others right away, and ${formatCurrency(booking.amount)} is marked as a refund due. They stay registered for the event, and aren't emailed about this.`,
        action: "Cancel ride",
      };
    case "refunded":
      return {
        title: `Mark ${formatCurrency(booking.amount)} refunded to ${booking.name}?`,
        description: `This only records it, so send the money by ${booking.paymentMethod} first. It comes off the event's revenue today.`,
        action: "Mark refunded",
      };
    case "kept":
      return {
        title: `Keep ${booking.name}'s ${formatCurrency(booking.amount)}?`,
        description:
          "It stays in the event's revenue and is no longer listed as a refund due. They aren't emailed about this.",
        action: "Keep payment",
      };
    case "reopen":
      return {
        title: `Mark ${booking.name}'s refund due again?`,
        description: booking.refundedAt
          ? `Use this if the ${formatCurrency(booking.amount)} wasn't sent back. It counts as the event's revenue again until it is.`
          : `${formatCurrency(booking.amount)} goes back on the list of refunds due.`,
        action: "Mark refund due",
      };
  }
}

function ConfirmChange({
  confirming,
  waiverSource,
  emailEnabled,
  onClose,
  onConfirm,
}: {
  confirming: Confirming | null;
  waiverSource: RideWaiverSource;
  emailEnabled: boolean;
  onClose: () => void;
  onConfirm: (confirming: Confirming) => void;
}) {
  const copy = confirming && changeCopy(confirming, emailEnabled, waiverSource);
  return (
    <AlertDialog
      open={confirming !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {confirming && copy && (
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy.title}</AlertDialogTitle>
            <AlertDialogDescription>{copy.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>
              {/* "Cancel" beside "Cancel ride" would read as the same thing. */}
              {confirming.kind === "cancel" ? "Keep ride" : "Cancel"}
            </AlertDialogCancel>
            <AlertDialogAction
              variant={
                confirming.kind === "release" || confirming.kind === "cancel"
                  ? "destructive"
                  : "default"
              }
              onClick={() => {
                onClose();
                onConfirm(confirming);
              }}
            >
              {copy.action}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      )}
    </AlertDialog>
  );
}
