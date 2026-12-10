"use client";

import { FormEvent, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { createPolicyAction } from "./policies-actions";
import {
  PolicyFormFields,
  emptyPolicyForm,
  packPolicyFormData,
  type PolicyFormState,
} from "./policy-form-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PortalFormSurface,
  PortalFormSurfaceClose,
} from "@/components/portal/portal-form-surface";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";

export function NewPolicyDialog() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<PolicyFormState>(() => emptyPolicyForm());
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  function update<K extends keyof PolicyFormState>(
    key: K,
    value: PolicyFormState[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) {
      setForm(emptyPolicyForm());
      setError(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    run(() => createPolicyAction(packPolicyFormData(form)), {
      onError: setError,
      onSuccess: () => {
        setOpen(false);
        toast.success("Policy added.");
      },
    });
  }

  return (
    <PortalFormSurface
      pending={isPending}
      open={open}
      onOpenChange={handleOpenChange}
      trigger={
        <Button type="button" className="shrink-0 whitespace-nowrap">
          Add policy
        </Button>
      }
      title="Add policy"
      description="Record a named organizational policy."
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
              "Add policy"
            )}
          </Button>
        </>
      }
    >
      <FieldGroup>
        <RequiredFieldsNote />
        <PolicyFormFields form={form} update={update} idPrefix="new-policy" />

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    </PortalFormSurface>
  );
}
