import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  formatEventGivingEndsOn,
  formatEventGivingGoal,
  publicEventGiving,
} from "@/lib/event-giving";

/**
 * "Support this event" (#1952): the event's own giving link, shown only when
 * its giving visibility is `public` and its end date has not passed
 * (`publicEventGiving()`); renders nothing otherwise. A link, never an embed.
 *
 * Says nothing about what a gift is worth at tax time, for the reason the
 * tenant-wide Give card does not (docs/legal-basis.md rule 1).
 */
export function EventGiveCard({
  event,
  now,
}: {
  event: Parameters<typeof publicEventGiving>[0];
  now?: Date;
}) {
  const giving = publicEventGiving(event, now);
  if (!giving) return null;
  return (
    <Card className="mt-8 max-w-2xl">
      <CardHeader>
        <CardTitle>Support this event</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {giving.goal !== null || giving.endsOn ? (
          <p className="app-muted text-sm">
            {giving.goal !== null
              ? `Raising ${formatEventGivingGoal(giving.goal)}`
              : null}
            {giving.goal !== null && giving.endsOn ? " · " : null}
            {giving.endsOn
              ? `Open through ${formatEventGivingEndsOn(giving.endsOn)}`
              : null}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <a
            href={giving.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants())}
          >
            Give to this event
          </a>
          {giving.providerLabel ? (
            <p className="app-muted text-sm">
              Opens on {giving.providerLabel}.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
