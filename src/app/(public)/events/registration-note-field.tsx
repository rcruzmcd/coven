"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";

/**
 * A registration's notes, behind an "Add a note" button (#2017). Most people
 * leave none, and once opened it stays open, so a note is never hidden.
 */
export function RegistrationNoteField({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // The button that was pressed is gone; the field it opened takes its focus.
  useEffect(() => {
    if (opened) textareaRef.current?.focus();
  }, [opened]);

  if (!opened && !value) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        onClick={() => setOpened(true)}
        disabled={disabled}
      >
        <Plus className="size-4" />
        Add a note
      </Button>
    );
  }

  return (
    <Field>
      <FieldLabel htmlFor={id}>Notes</FieldLabel>
      <Textarea
        ref={textareaRef}
        id={id}
        rows={3}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      />
    </Field>
  );
}
