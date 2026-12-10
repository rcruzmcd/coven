"use client";

import { ExternalLink } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import {
  EVENT_GIVING_VISIBILITIES,
  eventGivingIsOpen,
  formatEventGivingEndsOn,
  formatEventGivingGoal,
} from "@/lib/event-giving";
import { publicEventGivePath } from "@/app/(public)/events/event-path";
import type { EventRow } from "./event-badges";

/**
 * #1952. The event's own giving link (finance spec §5.25, "Per-event
 * giving"): where it opens, what it is raising toward, until when, and
 * whether the public event page shows it. Read under the event's own view;
 * edited under `finance:manage`, through the dialog in the card header.
 */
export function EventGivingTab({ event }: { event: EventRow }) {
  const url = event.giving_url?.trim() ?? "";
  if (!url) {
    return (
      <p className="app-muted text-sm">
        No giving link for this event. Add one to keep the event&rsquo;s
        fundraiser page, goal and end date here instead of in a message thread.
      </p>
    );
  }

  const goal = event.giving_goal == null ? null : Number(event.giving_goal);
  const endsOn = event.giving_ends_on ?? null;
  const open = eventGivingIsOpen(endsOn, event.timezone);
  const visibility =
    EVENT_GIVING_VISIBILITIES.find(
      (option) => option.value === event.giving_visibility,
    ) ?? EVENT_GIVING_VISIBILITIES[0];

  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-w-0 items-center gap-1 break-all underline-offset-4 hover:underline"
        >
          {url}
          <ExternalLink className="size-3.5 shrink-0" aria-hidden />
        </a>
        <CopyButton label="Copy link" getText={() => url} />
      </div>

      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        {event.giving_provider_label ? (
          <>
            <dt className="app-muted">Opens on</dt>
            <dd>{event.giving_provider_label}</dd>
          </>
        ) : null}
        <dt className="app-muted">Goal</dt>
        <dd>
          {goal !== null && Number.isFinite(goal)
            ? formatEventGivingGoal(goal)
            : "None set"}
        </dd>
        <dt className="app-muted">Ends</dt>
        <dd>
          {endsOn ? formatEventGivingEndsOn(endsOn) : "No end date"}
          {!open ? " (ended)" : null}
        </dd>
        <dt className="app-muted">Shown</dt>
        <dd>{visibility.label}</dd>
        <dt className="app-muted">Stable address</dt>
        <dd>
          <span className="font-mono text-xs break-all">
            {publicEventGivePath(event.id)}
          </span>{" "}
          <span className="app-muted">
            on your public site. Print this rather than the link above: it keeps
            working if the link changes.
          </span>
        </dd>
      </dl>
    </div>
  );
}
