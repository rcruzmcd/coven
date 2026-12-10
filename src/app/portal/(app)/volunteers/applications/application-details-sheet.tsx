"use client";

import { useState, type ComponentProps } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { ArrowLeft, Eye } from "lucide-react";
import { updateVolunteerApplicationStatusAction } from "./actions";
import {
  APPLICATION_PARAM,
  VOLUNTEER_APPLICATION_STATUSES,
  type VolunteerApplication,
  type VolunteerApplicationStatus,
} from "./application-types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { ReadOnlyField } from "@/components/ui/read-only-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { humanizeStatus } from "@/components/portal/status-badge";
import { formatDateTime } from "@/lib/format";
import { useDeepLinkedSheet } from "@/components/portal/use-deep-linked-sheet";
import { RecordMessages } from "@/components/portal/record-messages";
import {
  ClaimRowActions,
  ClaimedByCell,
} from "@/components/portal/queue-claims";
import {
  messagingDisabledReason,
  type MessageActor,
  type RecordMessageRow,
} from "@/lib/outbound-messages";
import { VolunteerApplicationMessageActions } from "./application-message-actions";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { formatCalendarDate } from "@/lib/format";
import {
  isExpired,
  type PersonScreeningRow,
} from "@/lib/portal/person-screenings";

// Base UI's Select.Value shows the raw value unless Root is told the labels,
// so the trigger reads "Placed" like the option (and the badge) rather than
// "placed".
const APPLICATION_STATUS_ITEMS = VOLUNTEER_APPLICATION_STATUSES.map(
  (status) => ({ value: status, label: humanizeStatus(status) }),
);

export function VolunteerApplicationDetailsSheet({
  application,
  canManage,
  claim,
  messages,
  messageActors,
  orgName,
  replyTo,
  orgEmailEnabled,
  canViewScreening,
  screenings,
  screeningToday,
  defaultOpen = false,
  withTrigger = true,
}: {
  application: VolunteerApplication;
  canManage: boolean;
  /** The row's claim controls (#1669), the same ones the list row offers. */
  claim: ComponentProps<typeof ClaimRowActions>;
  /** What has been sent to this applicant from the portal (#1204). */
  messages: RecordMessageRow[];
  messageActors: MessageActor[];
  /** For the composer's default subject; blank if the tenant is unresolved. */
  orgName: string;
  /** The tenant's Reply-To, so the composer can say where a reply lands. */
  replyTo: string | null;
  orgEmailEnabled: boolean;
  /**
   * Screening (#1360) answers to its own resource, so this is read separately
   * from `canManage` rather than implied by it.
   */
  canViewScreening: boolean;
  /** Outcomes recorded against this applicant's person record. */
  screenings: PersonScreeningRow[];
  /** The tenant's own day, so an expiry is not judged in the viewer's zone. */
  screeningToday: string;
  /** True when `?application=` names this row. */
  defaultOpen?: boolean;
  /**
   * False for the sheet the page renders when the linked application is not
   * on the current page of the list -- there is no row to hang an eye icon
   * off, and a second stray trigger above the table would be a control that
   * means nothing to anyone who did not arrive from the email.
   */
  withTrigger?: boolean;
}) {
  const { open, onOpenChange } = useDeepLinkedSheet(
    APPLICATION_PARAM,
    defaultOpen,
  );
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function handleStatusChange(status: string | null) {
    if (!status) return;
    setError(null);
    startTransition(async () => {
      const result = await updateVolunteerApplicationStatusAction(
        application.id,
        status as VolunteerApplicationStatus,
      );
      if ("error" in result) {
        setError(result.error);
        return;
      }
      toast.success("Application updated.");
      refreshThen();
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {withTrigger ? (
        <Tooltip>
          <SheetTrigger
            render={
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`View application from ${application.name}`}
                  />
                }
              />
            }
          >
            <Eye />
          </SheetTrigger>
          <TooltipContent>{`View application from ${application.name}`}</TooltipContent>
        </Tooltip>
      ) : null}
      <SheetContent side="right" showCloseButton={false}>
        <SheetHeader className="flex-row items-start gap-2 space-y-0">
          <Tooltip>
            <SheetClose
              render={
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Close"
                    />
                  }
                />
              }
            >
              <ArrowLeft />
            </SheetClose>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
          <div className="flex flex-1 flex-col gap-0.5">
            <SheetTitle>Volunteer application</SheetTitle>
            <SheetDescription>
              Submitted {formatDateTime(application.created_at)}
            </SheetDescription>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <FieldGroup>
            <ReadOnlyField label="Name" htmlFor="application-name">
              {application.name}
            </ReadOnlyField>
            <ReadOnlyField label="Email" htmlFor="application-email">
              {application.email}
            </ReadOnlyField>
            <ReadOnlyField label="Phone" htmlFor="application-phone">
              {application.phone || "—"}
            </ReadOnlyField>
            <ReadOnlyField label="Pronouns" htmlFor="application-pronouns">
              {application.pronouns || "—"}
            </ReadOnlyField>
            <ReadOnlyField
              label="Role interest"
              htmlFor="application-role-interest"
            >
              {application.role_interest || "—"}
            </ReadOnlyField>
            <ReadOnlyField
              label="Availability"
              htmlFor="application-availability"
            >
              {application.availability || "—"}
            </ReadOnlyField>

            {canManage ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Status</span>
                <Select
                  value={application.status}
                  items={APPLICATION_STATUS_ITEMS}
                  onValueChange={handleStatusChange}
                  disabled={isPending}
                >
                  <SelectTrigger aria-label="Application status">
                    {isPending ? <Spinner /> : null}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {APPLICATION_STATUS_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <ReadOnlyField label="Status" htmlFor="application-status">
                {humanizeStatus(application.status)}
              </ReadOnlyField>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Claimed by</span>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <ClaimedByCell claimant={application.claimant} />
                <ClaimRowActions {...claim} />
              </div>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>

          {/* Read only, deliberately. An outcome is recorded from the
              person's own profile, so there is one form, one action and one
              set of rules -- and the record belongs to the person rather than
              to the application they happened to arrive through (#1360). */}
          {canViewScreening ? (
            <section className="mt-6 flex flex-col gap-3">
              <h3 className="app-muted text-sm font-semibold">Screening</h3>
              {screenings.length === 0 ? (
                <p className="app-muted text-sm">
                  No screening outcome recorded.
                </p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {screenings.map((screening) => (
                    <li key={screening.id}>
                      <span className="font-medium">
                        Cleared for {screening.tier?.name ?? "—"}
                      </span>{" "}
                      <span className="app-muted">
                        {formatCalendarDate(screening.cleared_on)}
                      </span>{" "}
                      {isExpired(screening, screeningToday) && (
                        <Badge variant="destructive">Expired</Badge>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {application.person_id && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="self-start"
                  // Rendering as a Link means this is an anchor, not a
                  // <button>; Base UI warns on the console without it.
                  nativeButton={false}
                  render={
                    <Link href={`/portal/people/${application.person_id}`} />
                  }
                >
                  Open this person&apos;s profile
                </Button>
              )}
            </section>
          ) : null}

          {canManage ? (
            <section className="mt-6 flex flex-col gap-3">
              <h3 className="app-muted text-sm font-semibold">Messages</h3>
              <VolunteerApplicationMessageActions
                applicationId={application.id}
                applicantName={application.name}
                toEmail={application.email}
                orgName={orgName}
                replyTo={replyTo}
                disabledReason={messagingDisabledReason(
                  orgEmailEnabled,
                  application.email,
                  "This application has no email address to write to.",
                )}
              />
              <RecordMessages
                messages={messages}
                actors={messageActors}
                emptyMessage="Nothing has been sent to this applicant from the portal. The confirmation they received when they applied is not listed here — it was sent by the application itself."
              />
            </section>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
