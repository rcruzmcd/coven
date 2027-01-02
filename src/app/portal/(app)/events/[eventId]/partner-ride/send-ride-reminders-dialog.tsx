"use client";

import { useId, useState, useTransition, type FormEvent } from "react";
import {
  PortalFormSurface,
  PortalFormSurfaceClose,
} from "@/components/portal/portal-form-surface";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import type { EventRide } from "@/lib/partner-ride-bookings";
import {
  describeRideReminders,
  resolveRideReminders,
  RIDE_REMINDER_GROUPS,
  rideReminderBlocked,
  rideReminderIntro,
  rideReminderSubject,
  type RideReminderGroup,
} from "@/lib/ride-reminders";
import { sendRideRemindersAction } from "../../partner-ride-actions";

/**
 * Reminds one group about their payment, waiver or riders' details (#2007). The
 * count comes from the function the action resolves the send with; what is sent
 * up is the group and a checkbox, never a list of people. Mounted only while
 * open, so each opening starts afresh.
 */
export function SendRideRemindersDialog({
  eventId,
  eventName,
  ride,
  onOpenChange,
  onSent,
}: {
  eventId: string;
  eventName: string;
  ride: NonNullable<EventRide>;
  onOpenChange: (open: boolean) => void;
  onSent: () => void;
}) {
  const fieldId = useId();
  const [group, setGroup] = useState<RideReminderGroup>("payment");
  const [includeRecent, setIncludeRecent] = useState(false);
  const [batchId, setBatchId] = useState(() => crypto.randomUUID());
  // The moment it opened, so the count holds still while it is being read.
  const [openedAt] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const blocked = rideReminderBlocked(ride, group);
  const resolved = resolveRideReminders(ride.bookings, group, {
    includeRecent,
    now: openedAt,
  });
  const count = blocked ? 0 : resolved.recipients.length;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await sendRideRemindersAction({
        eventId,
        batchId,
        group,
        includeRecent,
      });
      if ("error" in result) {
        setError(result.error.message);
        setBatchId(crypto.randomUUID());
        return;
      }
      toast.success(
        `Sending to ${result.recipients} ${result.recipients === 1 ? "registrant" : "registrants"}.`,
        {
          description:
            "Any that fail are listed in that registrant's messages, and can be reminded again.",
        },
      );
      onOpenChange(false);
      onSent();
    });
  }

  return (
    <PortalFormSurface
      open
      onOpenChange={onOpenChange}
      title="Send reminders"
      description="Each registrant gets their own email with a fresh registration link."
      onSubmit={handleSubmit}
      footer={
        <>
          <PortalFormSurfaceClose
            render={<Button type="button" variant="secondary" />}
          >
            Cancel
          </PortalFormSurfaceClose>
          <Button type="submit" disabled={isPending || count === 0}>
            {isPending ? <Spinner /> : null}
            {count > 0
              ? `Send to ${count} ${count === 1 ? "registrant" : "registrants"}`
              : "Send"}
          </Button>
        </>
      }
    >
      <FieldGroup className="py-2">
        <FieldSet>
          <FieldLegend variant="label">Who to remind</FieldLegend>
          {RIDE_REMINDER_GROUPS.map((option) => (
            <Field key={option.key} orientation="horizontal">
              <input
                type="radio"
                id={`${fieldId}-${option.key}`}
                name={`${fieldId}-group`}
                className="mt-1 size-4 shrink-0 accent-primary"
                checked={group === option.key}
                aria-describedby={`${fieldId}-${option.key}-about`}
                onChange={() => {
                  setGroup(option.key);
                  setError(null);
                }}
              />
              <FieldContent>
                <FieldLabel htmlFor={`${fieldId}-${option.key}`}>
                  {option.label}
                </FieldLabel>
                <FieldDescription id={`${fieldId}-${option.key}-about`}>
                  {option.description}
                </FieldDescription>
              </FieldContent>
            </Field>
          ))}
        </FieldSet>

        <Field orientation="horizontal">
          <Checkbox
            id={`${fieldId}-recent`}
            checked={includeRecent}
            onCheckedChange={(checked) => setIncludeRecent(checked === true)}
          />
          <FieldLabel htmlFor={`${fieldId}-recent`} className="font-normal">
            Include anyone reminded in the last 24 hours
          </FieldLabel>
        </Field>

        <p className="text-sm" role="status">
          {blocked ?? describeRideReminders(resolved)}
        </p>

        <section
          aria-label="Email preview"
          className="flex flex-col gap-3 rounded-lg border p-3 text-sm break-words"
        >
          <p>
            <span className="app-muted">Subject: </span>
            {rideReminderSubject(group, eventName)}
          </p>
          <p>Hi [first name],</p>
          <p>
            {rideReminderIntro(
              group,
              eventName,
              ride.companyName,
              ride.waiverSource,
            )}
          </p>
          <p className="app-muted text-xs">
            {group === "payment"
              ? "Then their ride, amount due, how to pay and deadline, and their registration link."
              : group === "details"
                ? "Then their ride, how to pay if they still owe, and a link to fill in each rider. On a paid ride, the waiver comes next."
                : ride.waiverSource === "organization"
                  ? "Then which riders still need to accept, their ride, and their registration link. Each of those riders is emailed a new waiver link of their own."
                  : "Then which riders still need a waiver, the company's link and instructions, their ride, and their registration link."}
          </p>
        </section>

        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
      </FieldGroup>
    </PortalFormSurface>
  );
}
