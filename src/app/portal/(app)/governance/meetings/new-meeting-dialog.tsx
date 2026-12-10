"use client";

import { FormEvent, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { createMeetingAction } from "./actions";
import {
  MeetingEventSelect,
  useMeetingEventOptions,
} from "./meeting-event-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  PortalFormSurface,
  PortalFormSurfaceClose,
} from "@/components/portal/portal-form-surface";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";

const MEETING_TYPES = [
  { value: "board", label: "Board" },
  { value: "committee", label: "Committee" },
  { value: "annual", label: "Annual" },
  { value: "other", label: "Other" },
];

function getInitialFormState() {
  return {
    meetingDate: "",
    meetingType: "board",
    status: "scheduled",
    location: "",
    notes: "",
    eventId: "",
  };
}

export function NewMeetingDialog() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(getInitialFormState);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();
  const events = useMeetingEventOptions(open);

  function update<K extends keyof ReturnType<typeof getInitialFormState>>(
    key: K,
    value: ReturnType<typeof getInitialFormState>[K],
  ) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setForm(getInitialFormState());
      setError(null);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const formData = new FormData();
    // Convert here, in the browser, so the meeting's timezone-aware instant
    // is fixed using the user's own timezone rather than the server's.
    formData.set("meetingDate", new Date(form.meetingDate).toISOString());
    formData.set("meetingType", form.meetingType);
    formData.set("status", form.status);
    formData.set("location", form.location);
    formData.set("notes", form.notes);
    formData.set("eventId", form.eventId);

    run(() => createMeetingAction(formData), {
      onError: setError,
      onSuccess: () => {
        handleOpenChange(false);
        toast.success("Meeting created.");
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
          Schedule meeting
        </Button>
      }
      title="Schedule meeting"
      description="Basic meeting details — agenda and attendees are added separately."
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
              "Schedule meeting"
            )}
          </Button>
        </>
      }
    >
      <FieldGroup>
        <RequiredFieldsNote />
        <Field>
          <FieldLabel htmlFor="new-meeting-date" required>
            Date &amp; time
          </FieldLabel>
          <Input
            id="new-meeting-date"
            type="datetime-local"
            required
            value={form.meetingDate}
            onChange={(event) => update("meetingDate", event.target.value)}
          />
        </Field>

        <Field orientation="responsive">
          <Field>
            <FieldLabel htmlFor="new-meeting-type">Type</FieldLabel>
            <Select
              value={form.meetingType}
              onValueChange={(value) => update("meetingType", value ?? "board")}
            >
              <SelectTrigger id="new-meeting-type">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                {MEETING_TYPES.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="new-meeting-location">Location</FieldLabel>
            <Input
              id="new-meeting-location"
              value={form.location}
              onChange={(event) => update("location", event.target.value)}
            />
          </Field>
        </Field>

        <MeetingEventSelect
          id="new-meeting-event"
          events={events}
          value={form.eventId}
          onChange={(eventId) => update("eventId", eventId)}
        />

        <Field>
          <FieldLabel htmlFor="new-meeting-notes">Notes</FieldLabel>
          <Textarea
            id="new-meeting-notes"
            value={form.notes}
            onChange={(event) => update("notes", event.target.value)}
          />
        </Field>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </FieldGroup>
    </PortalFormSurface>
  );
}
