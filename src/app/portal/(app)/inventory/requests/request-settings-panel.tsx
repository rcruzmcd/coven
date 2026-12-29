"use client";

import { FormEvent, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import {
  updateGearRequestSettingsAction,
  type GearRequestActionResult,
} from "./actions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { runAction } from "@/components/portal/action-toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";
import { PaymentMethodsEditor } from "@/components/portal/payment-methods-editor";
import type { GearRequestSettings } from "@/lib/gear-requests";
import {
  withPaymentMethodKeys,
  type PaymentMethod,
} from "@/lib/payment-methods";

/**
 * How this organization hands gear over (#1032): whether it will post it,
 * which ways it accepts the postage payment, and what it tells a requester
 * in the confirmation email. Lives here rather than in Organization Settings
 * because it shapes exactly one feature (docs/portal-navigation.md).
 */
export function GearRequestSettingsPanel({
  settings,
  collectionLabel,
}: {
  settings: GearRequestSettings;
  collectionLabel: string;
}) {
  const [shippingEnabled, setShippingEnabled] = useState(
    settings.shippingEnabled,
  );
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>(
    settings.paymentMethods,
  );
  const [meetupInstructions, setMeetupInstructions] = useState(
    settings.meetupInstructions,
  );
  const [shippingInstructions, setShippingInstructions] = useState(
    settings.shippingInstructions,
  );
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const methods = withPaymentMethodKeys(paymentMethods);

    startTransition(async () => {
      const outcome = await runAction<GearRequestActionResult>(
        () =>
          updateGearRequestSettingsAction({
            shippingEnabled,
            paymentMethods: methods,
            meetupInstructions,
            shippingInstructions,
          }),
        {
          success: "Delivery settings saved.",
          onError: setError,
          onSuccess: () => refreshThen(),
        },
      );
      if (outcome.ok) setPaymentMethods(methods);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-lg font-semibold">Delivery and postage</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <RequiredFieldsNote />
            {error ? (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            ) : null}

            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p id="shipping-enabled-label" className="text-sm font-medium">
                  Offer shipping
                </p>
                <p className="app-muted mt-1 text-sm leading-relaxed">
                  When this is on, the public form lets a requester ask for
                  their items to be posted, at their own cost. Staff quote the
                  postage after packing; nothing ships until it is paid. Off
                  means every request is a meetup.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2 pt-0.5">
                <span className="app-muted w-8 text-right text-xs">
                  {shippingEnabled ? "On" : "Off"}
                </span>
                <Switch
                  checked={shippingEnabled}
                  onCheckedChange={setShippingEnabled}
                  disabled={isPending}
                  aria-labelledby="shipping-enabled-label"
                />
              </div>
            </div>

            <Field>
              <FieldLabel htmlFor="meetup-instructions">
                Meetup instructions
              </FieldLabel>
              <Textarea
                id="meetup-instructions"
                rows={3}
                value={meetupInstructions}
                onChange={(event) => setMeetupInstructions(event.target.value)}
              />
              <FieldDescription>
                Sent in the confirmation email to anyone who chose a meetup:
                where you usually hand {collectionLabel.toLowerCase()} over, and
                how you will get in touch.
              </FieldDescription>
            </Field>

            <Field>
              <FieldLabel htmlFor="shipping-instructions">
                Shipping instructions
              </FieldLabel>
              <Textarea
                id="shipping-instructions"
                rows={3}
                value={shippingInstructions}
                onChange={(event) =>
                  setShippingInstructions(event.target.value)
                }
              />
              <FieldDescription>
                Sent to anyone who chose shipping, after the standard note that
                you will quote the postage and post once it is paid.
              </FieldDescription>
            </Field>

            <PaymentMethodsEditor
              idPrefix="payment-method"
              methods={paymentMethods}
              onChange={setPaymentMethods}
              disabled={isPending}
              heading="Postage payment methods"
              description="The ways a requester can pay you for postage, e.g. Zelle or Venmo. Only the name appears on the public form; the handle and any instructions go in the confirmation email."
              emptyText="No payment methods yet. Shipping cannot be offered until there is at least one."
            />

            <div className="flex items-center justify-end gap-2">
              {isPending ? <Spinner className="size-4" /> : null}
              <Button type="submit" disabled={isPending} focusableWhenDisabled>
                Save settings
              </Button>
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
