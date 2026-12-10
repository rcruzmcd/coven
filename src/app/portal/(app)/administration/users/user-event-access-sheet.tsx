"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { ConfirmDeleteButton } from "@/components/portal/confirm-delete-button";
import { ViewerTime } from "@/components/viewer-time";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import type { EventAccessAreaOption } from "@/lib/auth/event-access";
import { revokeEventAccessAction } from "../../events/access-actions";
import { EventAccessAreaBadges } from "../../events/event-access-area-badges";
import type { TenantEventAccessEntry } from "./users-shared";

/**
 * An account's per-event access, from the Users table's Roles cell (#1992).
 * The overview lives here; a grant is changed on its event's Access card, which
 * each row links to. Removing one is the same action that card uses.
 */
export function UserEventAccessSheet({
  userName,
  grants,
  areas,
}: {
  userName: string;
  grants: TenantEventAccessEntry[];
  areas: readonly EventAccessAreaOption[];
}) {
  const { isPending, runWithToast } = useActionWithRefresh();

  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-label={`Event access for ${userName}: ${grants.length} ${grants.length === 1 ? "event" : "events"}`}
          />
        }
      >
        Event access · {grants.length}
      </SheetTrigger>
      <SheetContent side="right" size="2xl">
        <SheetHeader>
          <SheetTitle>Event access for {userName}</SheetTitle>
          <SheetDescription>
            Access to single events, outside the organization&apos;s roles.
            Change it on the event&apos;s Access card.
          </SheetDescription>
        </SheetHeader>
        <ul className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
          {grants.map((grant) => (
            <li
              key={grant.id}
              className="flex flex-col gap-2 rounded-lg border p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <Link
                    href={`/portal/events/${grant.event_id}?tab=access`}
                    className="truncate font-medium hover:underline"
                  >
                    {grant.event_name}
                  </Link>
                  <ViewerTime
                    iso={grant.event_starts_at}
                    fallbackZone="UTC"
                    className="app-muted text-xs"
                  />
                </div>
                <ConfirmDeleteButton
                  label={`Remove access to ${grant.event_name}`}
                  title={`Remove ${userName}'s access to ${grant.event_name}?`}
                  description="They lose access to this event at once. The audit log keeps a record."
                  confirmLabel="Remove"
                  pending={isPending}
                  onConfirm={() =>
                    runWithToast(() => revokeEventAccessAction(grant), {
                      success: `Access to ${grant.event_name} removed.`,
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                  {grant.level === "manage" ? "Manage" : "View"}
                </span>
                <EventAccessAreaBadges grantAreas={grant.areas} areas={areas} />
              </div>
              <p className="app-muted text-xs">
                Granted by {grant.granted_by_name ?? "an administrator"},{" "}
                <ViewerTime iso={grant.created_at} fallbackZone="UTC" />
              </p>
            </li>
          ))}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
