"use client";

import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  EMPTY_RIDER,
  RIDER_EMAIL_MAX_LENGTH,
  RIDER_NAME_MAX_LENGTH,
  RIDER_PHONE_MAX_LENGTH,
  rideStopLabel,
  type RiderDetails,
  type RideStop,
} from "@/lib/ride-riders";

/**
 * One set of fields per seat (#2015): who is riding, how the ride company can
 * reach them, and their stop. A rider with no stop of their own shows the
 * first rider's, which is what ridersFrom() sends.
 */
export function RideRiderFields({
  idPrefix,
  riders,
  seats,
  onChange,
  stops,
  timeZone,
  companyName,
  minorsAllowed,
  lockStops = false,
  disabled,
}: {
  idPrefix: string;
  /** May be longer than `seats`, while seats go down and up again. */
  riders: readonly RiderDetails[];
  seats: number;
  onChange: (riders: RiderDetails[]) => void;
  stops: readonly RideStop[];
  timeZone: string;
  companyName: string;
  /** Whether anybody under 18 may be riding (#2015). */
  minorsAllowed: boolean;
  /** Past the deadline: a rider who has a stop keeps it. */
  lockStops?: boolean;
  disabled?: boolean;
}) {
  if (seats < 1) return null;

  function update(index: number, patch: Partial<RiderDetails>) {
    onChange(
      Array.from({ length: Math.max(seats, riders.length) }, (_, at) => ({
        ...EMPTY_RIDER,
        ...riders[at],
        ...(at === index ? patch : {}),
      })),
    );
  }

  return (
    <>
      <FieldDescription>
        We share these details with {companyName} to book{" "}
        {seats === 1 ? "the seat" : "the seats"}.
        {minorsAllowed
          ? " For a rider under 18, give a parent or guardian's email and phone."
          : ""}
      </FieldDescription>
      {Array.from({ length: seats }, (_, index) => {
        const rider = riders[index] ?? EMPTY_RIDER;
        const id = `${idPrefix}-rider-${index}`;
        const chosen = rider.stop || (riders[0]?.stop ?? "");
        const stop = stops.find(({ key }) => key === chosen);
        return (
          <FieldSet key={index}>
            <FieldLegend variant="label">
              {seats === 1 ? "Rider" : `Rider ${index + 1}`}
            </FieldLegend>
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor={`${id}-name`} required>
                  Full name
                </FieldLabel>
                <Input
                  id={`${id}-name`}
                  required
                  maxLength={RIDER_NAME_MAX_LENGTH}
                  autoComplete="off"
                  disabled={disabled}
                  value={rider.name}
                  onChange={(event) =>
                    update(index, { name: event.target.value })
                  }
                />
              </Field>
              <Field orientation="responsive">
                <Field>
                  <FieldLabel htmlFor={`${id}-email`} required>
                    Email
                  </FieldLabel>
                  <Input
                    id={`${id}-email`}
                    type="email"
                    required
                    maxLength={RIDER_EMAIL_MAX_LENGTH}
                    autoComplete="off"
                    disabled={disabled}
                    value={rider.email}
                    onChange={(event) =>
                      update(index, { email: event.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-phone`} required>
                    Phone
                  </FieldLabel>
                  <Input
                    id={`${id}-phone`}
                    type="tel"
                    required
                    maxLength={RIDER_PHONE_MAX_LENGTH}
                    autoComplete="off"
                    disabled={disabled}
                    value={rider.phone}
                    onChange={(event) =>
                      update(index, { phone: event.target.value })
                    }
                  />
                </Field>
              </Field>
              {stops.length > 0 && (
                <Field>
                  <FieldLabel htmlFor={`${id}-stop`} required>
                    Stop
                  </FieldLabel>
                  <Select
                    items={stops.map((option) => ({
                      value: option.key,
                      label: rideStopLabel(option, timeZone),
                    }))}
                    value={chosen || null}
                    required
                    disabled={disabled || (lockStops && rider.stop !== "")}
                    onValueChange={(next) =>
                      update(index, { stop: String(next ?? "") })
                    }
                  >
                    <SelectTrigger id={`${id}-stop`} className="w-full">
                      <SelectValue placeholder="Choose one" />
                    </SelectTrigger>
                    <SelectContent>
                      {stops.map((option) => (
                        <SelectItem key={option.key} value={option.key}>
                          {rideStopLabel(option, timeZone)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    {stop?.address ? `${stop.address}. ` : ""}
                    Pickup and drop-off are at the same stop.
                  </FieldDescription>
                </Field>
              )}
            </FieldGroup>
          </FieldSet>
        );
      })}
    </>
  );
}
