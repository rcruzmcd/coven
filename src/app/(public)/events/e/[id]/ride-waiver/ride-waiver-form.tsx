"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { GUARDIAN_NAME_MAX_LENGTH } from "@/lib/ride-waiver";
import { acceptRideWaiverAction } from "./actions";

type Signer = "rider" | "guardian";

/**
 * The box under the organization's waiver (#2015). Unticked, always, and it
 * names the document, for #686's reasons. Saying who is accepting comes first,
 * because it changes whose name the acceptance is in.
 */
export function RideWaiverForm({
  token,
  riderName,
  minorsAllowed,
  title,
  version,
  children,
}: {
  token: string;
  riderName: string;
  minorsAllowed: boolean;
  title: string;
  version: number;
  /** The waiver itself, rendered on the server. */
  children: ReactNode;
}) {
  // Nobody is assumed to be 18 where somebody younger may be riding.
  const [signer, setSigner] = useState<Signer | null>(
    minorsAllowed ? null : "rider",
  );
  const [guardianName, setGuardianName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();
  const forRider = signer === "guardian";

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = !signer
      ? "Say who is accepting the waiver."
      : forRider && !guardianName.trim()
        ? "Enter your own full name."
        : !accepted
          ? "Tick the box to accept the waiver."
          : null;
    setError(problem);
    if (problem) return;
    run(
      () =>
        acceptRideWaiverAction({
          token,
          version,
          accepted,
          guardianName: forRider ? guardianName : null,
        }),
      { onError: setError },
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-6">
      {minorsAllowed && (
        <FieldSet>
          <FieldLegend variant="label">Who is accepting?</FieldLegend>
          <FieldGroup className="gap-3">
            {(
              [
                ["rider", `I'm ${riderName}, and I'm 18 or over`],
                [
                  "guardian",
                  `I'm the parent or legal guardian of ${riderName}, who is under 18`,
                ],
              ] as const
            ).map(([value, label]) => (
              <Field key={value} orientation="horizontal">
                <input
                  type="radio"
                  id={`ride-waiver-${value}`}
                  name="signer"
                  value={value}
                  checked={signer === value}
                  disabled={isPending}
                  onChange={() => setSigner(value)}
                  className="size-4 shrink-0 accent-[var(--primary)]"
                />
                <FieldLabel htmlFor={`ride-waiver-${value}`}>
                  {label}
                </FieldLabel>
              </Field>
            ))}
          </FieldGroup>
        </FieldSet>
      )}
      {forRider && (
        <Field>
          <FieldLabel htmlFor="ride-waiver-guardian-name" required>
            Your full name
          </FieldLabel>
          <Input
            id="ride-waiver-guardian-name"
            required
            autoComplete="name"
            maxLength={GUARDIAN_NAME_MAX_LENGTH}
            disabled={isPending}
            value={guardianName}
            onChange={(event) => setGuardianName(event.target.value)}
          />
        </Field>
      )}
      {children}
      <Field orientation="horizontal">
        <Checkbox
          id="ride-waiver-accept"
          checked={accepted}
          disabled={isPending}
          onCheckedChange={(next) => setAccepted(next === true)}
        />
        <FieldLabel htmlFor="ride-waiver-accept" required>
          I have read and accept the {title}
          {forRider ? ` for ${riderName}` : ""}
        </FieldLabel>
      </Field>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" className="w-fit" disabled={isPending}>
        {isPending ? "Saving…" : "Accept the waiver"}
      </Button>
    </form>
  );
}
