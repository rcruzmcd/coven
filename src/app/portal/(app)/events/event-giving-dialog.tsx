"use client";

import { useState } from "react";
import type { EventRow } from "./event-badges";
import { EventCardSettingsDialog } from "./event-card-settings-dialog";
import { updateEventGivingAction } from "./giving-actions";
import {
  EVENT_GIVING_VISIBILITIES,
  isEventGivingVisibility,
  type EventGivingVisibility,
} from "@/lib/event-giving";
import { MAX_GIVING_URL_LENGTH, MAX_PROVIDER_LABEL_LENGTH } from "@/lib/giving";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

const selectClassName =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

function formStateFor(event: EventRow) {
  return {
    url: event.giving_url ?? "",
    providerLabel: event.giving_provider_label ?? "",
    goal: event.giving_goal == null ? "" : String(event.giving_goal),
    endsOn: event.giving_ends_on ?? "",
    visibility: (isEventGivingVisibility(event.giving_visibility)
      ? event.giving_visibility
      : "share_only") as EventGivingVisibility,
  };
}

/**
 * #1952. Edits the event's giving link, under `finance:manage` (the card's
 * `manageAccess`). Clearing the address removes the whole giving block.
 */
export function EventGivingDialog({
  event,
  onSaved,
}: {
  event: EventRow;
  onSaved?: () => void;
}) {
  const [form, setForm] = useState(() => formStateFor(event));
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <EventCardSettingsDialog
      title="Giving link settings"
      description="Where people give to this event. Clear the address to remove the giving link."
      success="Giving link saved."
      onOpen={() => setForm(formStateFor(event))}
      buildFormData={() => {
        const formData = new FormData();
        formData.set("givingUrl", form.url);
        formData.set("givingProviderLabel", form.providerLabel);
        formData.set("givingGoal", form.goal);
        formData.set("givingEndsOn", form.endsOn);
        formData.set("givingVisibility", form.visibility);
        return formData;
      }}
      save={(formData) => updateEventGivingAction(event.id, formData)}
      onSaved={onSaved}
    >
      <Field>
        <FieldLabel htmlFor="event-giving-url">Giving page address</FieldLabel>
        <Input
          id="event-giving-url"
          type="url"
          inputMode="url"
          placeholder="https://"
          maxLength={MAX_GIVING_URL_LENGTH}
          value={form.url}
          onChange={(change) => set("url", change.target.value)}
        />
        <FieldDescription>
          The fundraiser page on your giving provider. Must start with https://.
        </FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="event-giving-label">Provider name</FieldLabel>
        <Input
          id="event-giving-label"
          maxLength={MAX_PROVIDER_LABEL_LENGTH}
          value={form.providerLabel}
          onChange={(change) => set("providerLabel", change.target.value)}
        />
        <FieldDescription>
          Shown as &ldquo;Opens on {form.providerLabel.trim() || "…"}&rdquo;.
          Optional.
        </FieldDescription>
      </Field>

      <Field orientation="responsive">
        <Field>
          <FieldLabel htmlFor="event-giving-goal">Goal</FieldLabel>
          <Input
            id="event-giving-goal"
            inputMode="decimal"
            placeholder="1500"
            value={form.goal}
            onChange={(change) => set("goal", change.target.value)}
          />
          <FieldDescription>Optional.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="event-giving-ends-on">Last day</FieldLabel>
          <Input
            id="event-giving-ends-on"
            type="date"
            value={form.endsOn}
            onChange={(change) => set("endsOn", change.target.value)}
          />
          <FieldDescription>
            Optional. The public card goes away after this day.
          </FieldDescription>
        </Field>
      </Field>

      <Field>
        <FieldLabel htmlFor="event-giving-visibility">
          Where it&rsquo;s shown
        </FieldLabel>
        <select
          id="event-giving-visibility"
          className={selectClassName}
          value={form.visibility}
          onChange={(change) =>
            set(
              "visibility",
              isEventGivingVisibility(change.target.value)
                ? change.target.value
                : "share_only",
            )
          }
        >
          {EVENT_GIVING_VISIBILITIES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <FieldDescription>
          {
            EVENT_GIVING_VISIBILITIES.find(
              (option) => option.value === form.visibility,
            )?.description
          }
        </FieldDescription>
      </Field>
    </EventCardSettingsDialog>
  );
}
