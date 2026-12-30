"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { ClipboardList, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { runAction } from "@/components/portal/action-toast";
import { PlaceCombobox } from "@/components/place-combobox";
import type { PlaceOption } from "@/lib/places/search-places-action";
import { ATTENDED_BEFORE_QUESTION } from "@/lib/attended-before";
import { PARTY_INCLUDES_MINOR_QUESTION } from "@/lib/minors";
import { NO_INSTAGRAM_LABEL } from "@/lib/registration-contact";
import { PaymentMethodsEditor } from "@/components/portal/payment-methods-editor";
import {
  withPaymentMethodKeys,
  type PaymentMethod,
} from "@/lib/payment-methods";
import { updateRidePaymentMethodsAction } from "./partner-ride-actions";
import {
  updateAsksAboutMinorsAction,
  updateProfileQuestionsOnFormAction,
  updateRequiresInstagramAction,
  updateServiceAreaAction,
  type RegistrationSettingsResult,
} from "./registration-settings-actions";

/**
 * This organization's public registration settings (#1416, #1647, #1699).
 *
 * A sheet on the Events page, the shape the Mountains sheet beside it took and
 * for its reason: settings that shape one form do not earn a route or a nav
 * entry. Saved on toggle, like the switches on Website > Legal documents.
 */
export function RegistrationSettingsSheet({
  asksAboutMinors,
  requiresInstagram,
  questionsOnForm,
  serviceArea,
  ridePaymentMethods,
  defaultOpen = false,
}: {
  asksAboutMinors: boolean;
  requiresInstagram: boolean;
  /** #2017. */
  questionsOnForm: boolean;
  serviceArea: PlaceOption[];
  /** Null when they could not be read: saving would replace them. */
  ridePaymentMethods: PaymentMethod[] | null;
  /** Linked to from an event's ride settings (#2015). */
  defaultOpen?: boolean;
}) {
  // Remounted on open, so each switch starts from the server's value.
  const [openKey, setOpenKey] = useState(0);

  return (
    <Sheet
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => {
        if (nextOpen) setOpenKey((key) => key + 1);
      }}
    >
      <SheetTrigger render={<Button type="button" variant="outline" />}>
        <ClipboardList className="size-4" />
        Registration
      </SheetTrigger>
      <SheetContent side="right" size="md">
        <SheetHeader>
          <SheetTitle>Registration</SheetTitle>
          <SheetDescription>
            Registration settings that apply to every event.
          </SheetDescription>
        </SheetHeader>
        <div
          key={openKey}
          className="flex flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4"
        >
          <SettingSwitch
            id="registration-asks-about-minors"
            label="Ask about under-18s at registration"
            initial={asksAboutMinors}
            save={updateAsksAboutMinorsAction}
            successOn="Registration now asks about under-18s."
            successOff="Registration no longer asks about under-18s."
          >
            Asks &ldquo;{PARTY_INCLUDES_MINOR_QUESTION}&rdquo; and, on a yes,
            for an accompanying adult and an emergency contact. Turning it off
            stops asking; answers already given stay on their registrations
            until they are cleared on the usual schedule.
          </SettingSwitch>
          <SettingSwitch
            id="registration-requires-instagram"
            label="Require an Instagram handle"
            initial={requiresInstagram}
            save={updateRequiresInstagramAction}
            successOn="Registration now requires an Instagram handle."
            successOff="Registration no longer requires an Instagram handle."
          >
            Registrants must give their Instagram handle, or tick &ldquo;
            {NO_INSTAGRAM_LABEL}&rdquo; and say how they&apos;d like to be
            reached instead. They can change it from the link in their
            confirmation email. Staff adding a registrant are not held to it.
          </SettingSwitch>
          <SettingSwitch
            id="registration-profile-questions-on-form"
            label="Ask optional questions on the form"
            initial={questionsOnForm}
            save={updateProfileQuestionsOnFormAction}
            successOn="Optional questions are now on the registration form."
            successOff="Optional questions are now asked after registering."
          >
            &ldquo;{ATTENDED_BEFORE_QUESTION}&rdquo; and your profile questions
            are normally asked once someone has registered, where they can skip
            them. Turn this on if you need the answers for planning: more people
            answer, but the form is longer. They stay optional either way.
          </SettingSwitch>
          <ServiceAreaSetting initial={serviceArea} />
          {ridePaymentMethods && (
            <RidePaymentMethodsSetting initial={ridePaymentMethods} />
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * The states, counties and boroughs this organization serves (#1699). A
 * place question suggests places inside them first; places elsewhere can
 * still be found. Empty, every place in the US ranks the same.
 */
function ServiceAreaSetting({ initial }: { initial: PlaceOption[] }) {
  const [places, setPlaces] = useState(initial);
  // Cleared after each pick, so the box is ready for the next one.
  const [pickerKey, setPickerKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function save(next: PlaceOption[], success: string) {
    const previous = places;
    setError(null);
    setPlaces(next);
    startTransition(async () => {
      const outcome = await runAction<RegistrationSettingsResult>(
        () => updateServiceAreaAction(next.map((place) => place.id)),
        { success, onError: setError, onSuccess: () => refreshThen() },
      );
      if (!outcome.ok) setPlaces(previous);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <p id="registration-service-area-label" className="text-sm font-medium">
          Service area
        </p>
        <p
          id="registration-service-area-help"
          className="app-muted mt-1 text-sm"
        >
          The states, counties and boroughs you serve. Place questions suggest
          places inside them first; anywhere else can still be found. With none
          set, every place in the US is suggested equally.
        </p>
      </div>
      {places.length > 0 && (
        <ul
          aria-labelledby="registration-service-area-label"
          className="flex flex-wrap gap-2"
        >
          {places.map((place) => (
            <li key={place.id}>
              <Badge variant="secondary" className="gap-1 pr-1">
                {place.label}
                <button
                  type="button"
                  className="rounded-sm p-0.5 hover:bg-muted disabled:opacity-50"
                  aria-label={`Remove ${place.label}`}
                  disabled={isPending}
                  onClick={() =>
                    save(
                      places.filter((other) => other.id !== place.id),
                      `Removed ${place.label} from the service area.`,
                    )
                  }
                >
                  <X className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <PlaceCombobox
          key={pickerKey}
          id="registration-service-area"
          granularity="area"
          value={null}
          placeholder="Add a state, county or borough"
          labelledBy="registration-service-area-label"
          describedBy="registration-service-area-help"
          disabled={isPending}
          onChange={(place) => {
            if (!place || places.some((other) => other.id === place.id)) {
              return;
            }
            setPickerKey((key) => key + 1);
            save(
              [...places, place],
              `Added ${place.label} to the service area.`,
            );
          }}
        />
        {isPending && <Spinner className="size-4" />}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/**
 * How partner rides are paid for (#2003), on every event that offers one;
 * each event then chooses which of these it takes. Saved with a button,
 * unlike the switches above, since a method is several typed fields.
 */
function RidePaymentMethodsSetting({ initial }: { initial: PaymentMethod[] }) {
  const [methods, setMethods] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const keyed = withPaymentMethodKeys(methods);
    startTransition(async () => {
      const outcome = await runAction<RegistrationSettingsResult>(
        () => updateRidePaymentMethodsAction(keyed),
        {
          success: "Partner ride payment methods saved.",
          onError: setError,
          onSuccess: () => refreshThen(),
        },
      );
      if (outcome.ok) setMethods(keyed);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3">
      <PaymentMethodsEditor
        idPrefix="ride-payment-method"
        methods={methods}
        onChange={setMethods}
        disabled={isPending}
        heading="Partner ride payment methods"
        description="How registrants can pay you for a partner ride, e.g. Venmo. Each event with a ride chooses which of these it takes. The handle and instructions are shown once someone has asked for seats."
        emptyText="No payment methods yet. A partner ride can't take requests until there is at least one."
      />
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div className="flex items-center justify-end gap-2">
        {isPending && <Spinner className="size-4" />}
        <Button
          type="submit"
          size="sm"
          disabled={isPending}
          focusableWhenDisabled
        >
          Save payment methods
        </Button>
      </div>
    </form>
  );
}

function SettingSwitch({
  id,
  label,
  initial,
  save,
  successOn,
  successOff,
  children,
}: {
  id: string;
  label: string;
  initial: boolean;
  save: (enabled: boolean) => Promise<RegistrationSettingsResult>;
  successOn: string;
  successOff: string;
  children: ReactNode;
}) {
  const [checked, setChecked] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function handleChange(next: boolean) {
    setError(null);
    setChecked(next);
    startTransition(async () => {
      const outcome = await runAction<RegistrationSettingsResult>(
        () => save(next),
        {
          success: next ? successOn : successOff,
          onError: setError,
          onSuccess: () => refreshThen(),
        },
      );
      if (!outcome.ok) setChecked(!next);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id={`${id}-label`} className="text-sm font-medium">
            {label}
          </p>
          <p id={`${id}-help`} className="app-muted mt-1 text-sm">
            {children}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {isPending && <Spinner className="size-4" />}
          <Switch
            checked={checked}
            onCheckedChange={handleChange}
            disabled={isPending}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-help`}
          />
        </div>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
