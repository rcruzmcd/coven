"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_PAYMENT_METHODS, type PaymentMethod } from "@/lib/payment-methods";

/**
 * Edits a tenant's list of payment methods (gear postage, partner rides). It
 * holds no state and saves nothing: the form around it does.
 *
 * A method's key is derived from its name once, when it is first saved
 * (`withPaymentMethodKeys`), and never from a later rename: records store the
 * key, and "Zelle" becoming "Zelle (preferred)" must not orphan them.
 */
export function PaymentMethodsEditor({
  idPrefix,
  methods,
  onChange,
  disabled = false,
  heading,
  description,
  emptyText,
}: {
  idPrefix: string;
  methods: PaymentMethod[];
  onChange: (methods: PaymentMethod[]) => void;
  disabled?: boolean;
  heading: string;
  description: string;
  emptyText: string;
}) {
  function updateMethod(index: number, patch: Partial<PaymentMethod>) {
    onChange(
      methods.map((method, i) =>
        i === index ? { ...method, ...patch } : method,
      ),
    );
  }

  function addMethod() {
    onChange([
      ...methods,
      { key: "", label: "", handle: "", instructions: "" },
    ]);
  }

  function removeMethod(index: number) {
    onChange(methods.filter((_, i) => i !== index));
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{heading}</p>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={addMethod}
          disabled={disabled || methods.length >= MAX_PAYMENT_METHODS}
        >
          <Plus className="size-4" />
          Add method
        </Button>
      </div>
      <p className="app-muted text-sm leading-relaxed">{description}</p>
      {methods.length === 0 ? (
        <p className="app-muted rounded-lg border border-dashed border-[var(--line)] p-3 text-sm">
          {emptyText}
        </p>
      ) : (
        methods.map((method, index) => (
          <fieldset
            key={index}
            className="rounded-lg border border-[var(--line)] p-3"
          >
            <legend className="px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Method {index + 1}
            </legend>
            <FieldGroup>
              <Field orientation="responsive">
                <Field>
                  <FieldLabel htmlFor={`${idPrefix}-${index}-label`} required>
                    Name
                  </FieldLabel>
                  <Input
                    id={`${idPrefix}-${index}-label`}
                    required
                    value={method.label}
                    onChange={(event) =>
                      updateMethod(index, { label: event.target.value })
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${idPrefix}-${index}-handle`}>
                    Handle or account
                  </FieldLabel>
                  <Input
                    id={`${idPrefix}-${index}-handle`}
                    value={method.handle}
                    onChange={(event) =>
                      updateMethod(index, {
                        handle: event.target.value,
                      })
                    }
                  />
                </Field>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${idPrefix}-${index}-instructions`}>
                  Instructions
                </FieldLabel>
                <Textarea
                  id={`${idPrefix}-${index}-instructions`}
                  rows={2}
                  value={method.instructions}
                  onChange={(event) =>
                    updateMethod(index, {
                      instructions: event.target.value,
                    })
                  }
                />
              </Field>
              <div className="flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => removeMethod(index)}
                  disabled={disabled}
                  focusableWhenDisabled
                >
                  <Trash2 className="size-4" />
                  Remove
                </Button>
              </div>
            </FieldGroup>
          </fieldset>
        ))
      )}
    </div>
  );
}
