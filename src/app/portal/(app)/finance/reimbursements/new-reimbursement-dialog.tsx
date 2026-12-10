"use client";

import { FormEvent, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { createReimbursementAction } from "./actions";
import {
  ReimbursementFormFields,
  emptyReimbursementForm,
  packReimbursementFormData,
  type ReimbursementFormState,
} from "./reimbursement-form-fields";
import type { EventOption } from "./reimbursements-shared";
import { PersonPicker, type PickedPerson } from "../../people/person-picker";
import type { PersonListItem } from "../../people/actions";
import {
  DiscardChangesDialog,
  useUnsavedChangesGuard,
} from "@/components/portal/unsaved-changes-guard";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PortalFormSurface,
  PortalFormSurfaceClose,
} from "@/components/portal/portal-form-surface";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";

export function NewReimbursementDialog({
  people,
  events,
  defaultEventId,
}: {
  people: PersonListItem[];
  events: EventOption[];
  defaultEventId?: string;
}) {
  const [open, setOpen] = useState(false);
  const [availablePeople, setAvailablePeople] = useState(people);
  const [selectedPerson, setSelectedPerson] = useState<PickedPerson | null>(
    null,
  );
  const [form, setForm] = useState<ReimbursementFormState>(() =>
    emptyReimbursementForm(defaultEventId),
  );
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  function update<K extends keyof ReimbursementFormState>(
    key: K,
    value: ReimbursementFormState[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  // Compared against a fresh empty form rather than tracked with a flag, so
  // typing and then clearing a field doesn't count as unsaved work.
  const baseline = emptyReimbursementForm(defaultEventId);
  const dirty =
    selectedPerson !== null ||
    (Object.keys(baseline) as (keyof ReimbursementFormState)[]).some(
      (key) => form[key] !== baseline[key],
    );
  const guard = useUnsavedChangesGuard(dirty);

  function resetForm() {
    setSelectedPerson(null);
    setForm(emptyReimbursementForm(defaultEventId));
    setError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!guard.allowOpenChange(nextOpen)) return;
    setOpen(nextOpen);
    if (nextOpen) resetForm();
  }

  function handlePersonCreated(person: PickedPerson) {
    setAvailablePeople((prev) => [...prev, person]);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!selectedPerson) {
      setError("Select or create who is requesting reimbursement.");
      return;
    }

    run(
      () =>
        createReimbursementAction(
          packReimbursementFormData(form, selectedPerson.id),
        ),
      {
        onError: setError,
        onSuccess: () => {
          resetForm();
          setOpen(false);
          toast.success("Reimbursement request submitted.");
        },
      },
    );
  }

  return (
    <>
      <DiscardChangesDialog
        guard={guard}
        subject="this reimbursement request"
        onDiscard={() => {
          resetForm();
          setOpen(false);
        }}
      />
      <PortalFormSurface
        pending={isPending}
        open={open}
        onOpenChange={handleOpenChange}
        trigger={
          <Button type="button" className="shrink-0 whitespace-nowrap">
            New Reimbursement
          </Button>
        }
        title="Add reimbursement"
        description="Record a new reimbursement request."
        onSubmit={handleSubmit}
        footer={
          <>
            <PortalFormSurfaceClose
              render={<Button type="button" variant="secondary" />}
            >
              Cancel
            </PortalFormSurfaceClose>
            <Button type="submit" disabled={isPending}>
              {isPending ? (
                <>
                  <Spinner /> Saving...
                </>
              ) : (
                "Add reimbursement"
              )}
            </Button>
          </>
        }
      >
        <FieldGroup>
          <RequiredFieldsNote />
          <Field>
            <FieldLabel htmlFor="new-reimbursement-requester">
              Requester
            </FieldLabel>
            <PersonPicker
              id="new-reimbursement-requester"
              people={availablePeople}
              selected={selectedPerson}
              onSelect={setSelectedPerson}
              onPersonCreated={handlePersonCreated}
            />
          </Field>

          <ReimbursementFormFields
            form={form}
            update={update}
            events={events}
            idPrefix="new-reimbursement"
          />

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </FieldGroup>
      </PortalFormSurface>
    </>
  );
}
