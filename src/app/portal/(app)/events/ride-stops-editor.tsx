"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  MAX_RIDE_STOPS,
  STOP_ADDRESS_MAX_LENGTH,
  STOP_LABEL_MAX_LENGTH,
} from "@/lib/ride-riders";

/** A stop as typed. `key` is "" until it is first saved. */
export type RideStopDraft = {
  key: string;
  label: string;
  address: string;
  /** A datetime-local value, in the browser's zone. */
  departsAt: string;
};

/** The stops a ride makes (#2015). Holds no state: the settings form does. */
export function RideStopsEditor({
  stops,
  onChange,
  defaultDepartsAt,
}: {
  stops: RideStopDraft[];
  onChange: (stops: RideStopDraft[]) => void;
  /** Where a new stop's time starts: the event's own date. */
  defaultDepartsAt: string;
}) {
  const update = (index: number, patch: Partial<RideStopDraft>) =>
    onChange(
      stops.map((stop, at) => (at === index ? { ...stop, ...patch } : stop)),
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">Stops</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={stops.length >= MAX_RIDE_STOPS}
          onClick={() =>
            onChange([
              ...stops,
              {
                key: "",
                label: "",
                address: "",
                departsAt: stops.at(-1)?.departsAt || defaultDepartsAt,
              },
            ])
          }
        >
          <Plus className="size-4" />
          Add stop
        </Button>
      </div>
      <p className="app-muted text-sm leading-relaxed">
        Each rider chooses one, for pickup and drop-off, and you see how many to
        expect at each. With none, riders aren&apos;t asked.
      </p>
      {stops.map((stop, index) => (
        <fieldset
          key={index}
          className="rounded-lg border border-[var(--line)] p-3"
        >
          <legend className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Stop {index + 1}
          </legend>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor={`ride-stop-${index}-label`} required>
                Name
              </FieldLabel>
              <Input
                id={`ride-stop-${index}-label`}
                required
                maxLength={STOP_LABEL_MAX_LENGTH}
                placeholder="Union Square"
                value={stop.label}
                onChange={(event) =>
                  update(index, { label: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`ride-stop-${index}-address`}>
                Address
              </FieldLabel>
              <Input
                id={`ride-stop-${index}-address`}
                maxLength={STOP_ADDRESS_MAX_LENGTH}
                value={stop.address}
                onChange={(event) =>
                  update(index, { address: event.target.value })
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`ride-stop-${index}-departs`}>
                Pickup time, in your time zone
              </FieldLabel>
              <Input
                id={`ride-stop-${index}-departs`}
                type="datetime-local"
                value={stop.departsAt}
                onChange={(event) =>
                  update(index, { departsAt: event.target.value })
                }
              />
            </Field>
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={`Remove stop ${index + 1}`}
                onClick={() => onChange(stops.filter((_, at) => at !== index))}
              >
                <Trash2 className="size-4" />
                Remove
              </Button>
            </div>
          </FieldGroup>
        </fieldset>
      ))}
    </div>
  );
}
