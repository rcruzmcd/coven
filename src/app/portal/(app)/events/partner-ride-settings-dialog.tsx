"use client";

import { useState } from "react";
import Link from "next/link";
import type { EventRow } from "./event-badges";
import { EventCardSettingsDialog } from "./event-card-settings-dialog";
import { updateEventPartnerRideAction } from "./partner-ride-actions";
import {
  RIDE_COMPANY_MAX_LENGTH,
  RIDE_DETAILS_MAX_LENGTH,
  RIDE_SEATS_MAX,
  RIDE_WAIVER_INSTRUCTIONS_MAX_LENGTH,
  offeredRideMethods,
} from "@/lib/partner-ride";
import { parseRideStops } from "@/lib/ride-riders";
import { RideStopsEditor, type RideStopDraft } from "./ride-stops-editor";
import { parseRideWaiverSource, RIDE_WAIVER_SOURCES } from "@/lib/ride-waiver";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { MAX_GIVING_URL_LENGTH } from "@/lib/giving";
import {
  datetimeLocalToUtcIsoInBrowser,
  utcIsoToDatetimeLocalInBrowser,
} from "@/lib/time";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

function formStateFor(event: EventRow) {
  const ride = event.partner_ride;
  const tenantMethods = event.ride_payment_methods ?? [];
  return {
    companyName: ride?.company_name ?? "",
    pickupDetails: ride?.pickup_details ?? "",
    returnDetails: ride?.return_details ?? "",
    pricePerSeat: ride ? Number(ride.price_per_seat).toFixed(2) : "",
    seats: ride ? String(ride.seats) : "",
    // A new ride starts from the event's date, in the browser's zone (#1063).
    paymentDeadline: utcIsoToDatetimeLocalInBrowser(
      ride ? ride.payment_deadline : event.starts_at,
    ),
    // A new ride takes every method; staff untick what this one doesn't.
    paymentMethods: (ride
      ? offeredRideMethods(ride, tenantMethods)
      : tenantMethods
    ).map((method) => method.key),
    waiverSource: parseRideWaiverSource(ride?.waiver_source),
    waiverUrl: ride?.waiver_url ?? "",
    waiverInstructions: ride?.waiver_instructions ?? "",
    stops: parseRideStops(ride?.stops).map((stop): RideStopDraft => ({
      key: stop.key,
      label: stop.label,
      address: stop.address ?? "",
      departsAt: utcIsoToDatetimeLocalInBrowser(stop.departsAt),
    })),
  };
}

/** #2003. The Partner ride card's settings: the ride this event offers. */
export function PartnerRideSettingsDialog({
  event,
  onSaved,
}: {
  event: EventRow;
  onSaved?: () => void;
}) {
  const [form, setForm] = useState(() => formStateFor(event));
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const tenantMethods = event.ride_payment_methods ?? [];

  return (
    <EventCardSettingsDialog
      title="Partner ride settings"
      description="A ride with an outside company that registrants pay you for."
      success="Partner ride saved."
      onOpen={() => setForm(formStateFor(event))}
      buildFormData={() => {
        const formData = new FormData();
        formData.set("companyName", form.companyName);
        formData.set("pickupDetails", form.pickupDetails);
        formData.set("returnDetails", form.returnDetails);
        formData.set("pricePerSeat", form.pricePerSeat);
        formData.set("seats", form.seats);
        formData.set(
          "paymentDeadline",
          (form.paymentDeadline &&
            datetimeLocalToUtcIsoInBrowser(form.paymentDeadline)) ||
            "",
        );
        for (const key of form.paymentMethods) {
          formData.append("paymentMethods", key);
        }
        formData.set("waiverSource", form.waiverSource);
        formData.set("waiverUrl", form.waiverUrl);
        formData.set("waiverInstructions", form.waiverInstructions);
        formData.set(
          "stops",
          JSON.stringify(
            form.stops.map((stop) => ({
              ...stop,
              departsAt:
                (stop.departsAt &&
                  datetimeLocalToUtcIsoInBrowser(stop.departsAt)) ||
                "",
            })),
          ),
        );
        return formData;
      }}
      save={(formData) => updateEventPartnerRideAction(event.id, formData)}
      onSaved={onSaved}
    >
      <Field>
        <FieldLabel htmlFor="ride-companyName" required>
          Company
        </FieldLabel>
        <Input
          id="ride-companyName"
          required
          maxLength={RIDE_COMPANY_MAX_LENGTH}
          value={form.companyName}
          onChange={(change) => set("companyName", change.target.value)}
        />
      </Field>

      <Field>
        <FieldLabel htmlFor="ride-pickupDetails">Pickup</FieldLabel>
        <Textarea
          id="ride-pickupDetails"
          rows={2}
          maxLength={RIDE_DETAILS_MAX_LENGTH}
          value={form.pickupDetails}
          onChange={(change) => set("pickupDetails", change.target.value)}
        />
        <FieldDescription>Where and when it leaves.</FieldDescription>
      </Field>

      <Field>
        <FieldLabel htmlFor="ride-returnDetails">Return</FieldLabel>
        <Textarea
          id="ride-returnDetails"
          rows={2}
          maxLength={RIDE_DETAILS_MAX_LENGTH}
          value={form.returnDetails}
          onChange={(change) => set("returnDetails", change.target.value)}
        />
      </Field>

      <RideStopsEditor
        stops={form.stops}
        onChange={(stops) => set("stops", stops)}
        defaultDepartsAt={utcIsoToDatetimeLocalInBrowser(event.starts_at)}
      />

      <Field orientation="responsive">
        <Field>
          <FieldLabel htmlFor="ride-pricePerSeat" required>
            Price per seat
          </FieldLabel>
          <Input
            id="ride-pricePerSeat"
            required
            inputMode="decimal"
            placeholder="45"
            value={form.pricePerSeat}
            onChange={(change) => set("pricePerSeat", change.target.value)}
          />
          <FieldDescription>
            A change applies to new requests only.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="ride-seats" required>
            Seats available
          </FieldLabel>
          <Input
            id="ride-seats"
            required
            type="number"
            min={1}
            max={RIDE_SEATS_MAX}
            step={1}
            value={form.seats}
            onChange={(change) => set("seats", change.target.value)}
          />
        </Field>
      </Field>

      <Field>
        <FieldLabel htmlFor="ride-paymentDeadline">Payment deadline</FieldLabel>
        <Input
          id="ride-paymentDeadline"
          type="datetime-local"
          max={utcIsoToDatetimeLocalInBrowser(event.starts_at) || undefined}
          value={form.paymentDeadline}
          onChange={(change) => set("paymentDeadline", change.target.value)}
        />
        <FieldDescription>
          In your time zone. Seats can&apos;t be requested after it. Blank means
          until the event starts.
        </FieldDescription>
      </Field>

      <FieldSet>
        <FieldLegend variant="label">Payment methods</FieldLegend>
        {tenantMethods.length === 0 ? (
          <FieldDescription>
            None set up yet.{" "}
            <Link
              href="/portal/events?settings=registration"
              target="_blank"
              className="underline"
            >
              Add them in the organization&apos;s registration settings
            </Link>
            , then reload this page and choose them here.
          </FieldDescription>
        ) : (
          <FieldGroup className="gap-3">
            {tenantMethods.map((method) => (
              <Field key={method.key} orientation="horizontal">
                <Checkbox
                  id={`ride-method-${method.key}`}
                  checked={form.paymentMethods.includes(method.key)}
                  onCheckedChange={(checked) =>
                    set(
                      "paymentMethods",
                      checked
                        ? [...form.paymentMethods, method.key]
                        : form.paymentMethods.filter(
                            (key) => key !== method.key,
                          ),
                    )
                  }
                />
                <FieldLabel htmlFor={`ride-method-${method.key}`}>
                  {method.label}
                </FieldLabel>
              </Field>
            ))}
          </FieldGroup>
        )}
      </FieldSet>

      <Field>
        <FieldLabel htmlFor="ride-waiverSource">Waiver</FieldLabel>
        <Select
          items={RIDE_WAIVER_SOURCES.map(({ key, label }) => ({
            value: key,
            label,
          }))}
          value={form.waiverSource}
          onValueChange={(next) =>
            set("waiverSource", parseRideWaiverSource(next))
          }
        >
          <SelectTrigger id="ride-waiverSource" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RIDE_WAIVER_SOURCES.map(({ key, label }) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          {
            RIDE_WAIVER_SOURCES.find(({ key }) => key === form.waiverSource)
              ?.description
          }
          {form.waiverSource === "organization" &&
            !event.own_waiver_in_force &&
            " You haven't published one yet: do that under Website, Legal documents, before confirming payments."}
        </FieldDescription>
      </Field>

      {form.waiverSource === "company" && (
        <>
          <Field>
            <FieldLabel htmlFor="ride-waiverUrl">
              Company&apos;s waiver link
            </FieldLabel>
            <Input
              id="ride-waiverUrl"
              type="url"
              inputMode="url"
              placeholder="https://"
              maxLength={MAX_GIVING_URL_LENGTH}
              value={form.waiverUrl}
              onChange={(change) => set("waiverUrl", change.target.value)}
            />
            <FieldDescription>
              Sent only after you confirm a payment.
            </FieldDescription>
          </Field>

          <Field>
            <FieldLabel htmlFor="ride-waiverInstructions">
              Waiver instructions
            </FieldLabel>
            <Textarea
              id="ride-waiverInstructions"
              rows={4}
              maxLength={RIDE_WAIVER_INSTRUCTIONS_MAX_LENGTH}
              value={form.waiverInstructions}
              onChange={(change) =>
                set("waiverInstructions", change.target.value)
              }
            />
            <FieldDescription>
              Sent with the link, only after you confirm a payment.
            </FieldDescription>
          </Field>
        </>
      )}
    </EventCardSettingsDialog>
  );
}
