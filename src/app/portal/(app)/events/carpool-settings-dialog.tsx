"use client";

import { useState } from "react";
import { updateEventCarpoolSettingsAction } from "./actions";
import type { EventRow } from "./event-badges";
import { EventCardSettingsDialog } from "./event-card-settings-dialog";
import {
  EVENT_CARPOOL_NOTICE_MAX_LENGTH,
  carpoolNoticeMode,
  carpoolNoticeText,
  toEventCarpoolNotice,
  type CarpoolNoticeMode,
} from "@/lib/event-carpools";
import { OWN_WAY_LABEL } from "@/lib/getting-there";
import { offeredOptions } from "@/lib/registration-questions";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

const NO_SEATS_QUESTION = "__typed__";
const NO_CARPOOL_QUESTION = "__none__";

const CARPOOL_NOTICE_MODE_LABELS: Record<CarpoolNoticeMode, string> = {
  organization: "Your organization's notice",
  custom: "A notice for this event",
  hidden: "Don't show a notice",
};

/**
 * #1649. The saved, live `number` questions a new car's seats can come from.
 * Saved only: the pointer names a stored row.
 */
export function seatsQuestionChoices(event: EventRow) {
  return (event.registration_questions ?? []).filter(
    (question) =>
      question.kind === "number" &&
      !(question as { archived_at?: string | null }).archived_at,
  );
}

/**
 * #2016. The saved questions that can be the carpool one; the database holds
 * the same rule, in `carpool_question_usable()`.
 */
function carpoolQuestionChoices(event: EventRow) {
  return (event.registration_questions ?? []).filter(
    (question) =>
      question.kind === "single_choice" &&
      !question.show_if &&
      !question.allow_other &&
      !(question as { archived_at?: string | null }).archived_at,
  );
}

function formStateFor(event: EventRow) {
  return {
    open: event.carpool_open ?? true,
    questionId: event.carpool_question_id ?? "",
    ownWayOptionId: event.carpool_own_way_option_id ?? "",
    seatsQuestionId: event.carpool_seats_question_id ?? "",
    noticeMode: carpoolNoticeMode(event.carpool_cost_notice),
    noticeText: carpoolNoticeText(
      toEventCarpoolNotice(event.carpool_cost_notice) ?? [],
    ),
  };
}

/**
 * #1780. The Carpools card's settings, moved off Registration: whether carpool
 * is open and which question asks about it (#2016), where a new car's seats
 * come from and the cost notice registrants are shown.
 */
export function CarpoolSettingsDialog({
  event,
  onSaved,
}: {
  event: EventRow;
  onSaved?: () => void;
}) {
  const [form, setForm] = useState(() => formStateFor(event));
  const choices = seatsQuestionChoices(event);
  const carpoolQuestions = carpoolQuestionChoices(event);
  const carpoolQuestion = carpoolQuestions.find(
    ({ id }) => id === form.questionId,
  );

  return (
    <EventCardSettingsDialog
      title="Carpool settings"
      success="Carpool settings saved."
      onOpen={() => setForm(formStateFor(event))}
      buildFormData={() => {
        const formData = new FormData();
        formData.set("carpoolOpen", form.open ? "on" : "off");
        formData.set("carpoolQuestionId", form.questionId);
        formData.set("carpoolOwnWayOptionId", form.ownWayOptionId);
        formData.set("carpoolSeatsQuestionId", form.seatsQuestionId);
        formData.set("carpoolNoticeMode", form.noticeMode);
        formData.set("carpoolNoticeText", form.noticeText);
        return formData;
      }}
      save={(formData) => updateEventCarpoolSettingsAction(event.id, formData)}
      onSaved={onSaved}
    >
      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="carpools-open">Carpool is open</FieldLabel>
          <FieldDescription>
            {form.open
              ? "Registrants are asked about carpools."
              : form.questionId
                ? "Registrants aren't asked about carpools. Answers already given are kept."
                : "Choose the carpool question below, or it is still asked."}{" "}
            Only you change this: it never opens or closes by itself.
          </FieldDescription>
        </FieldContent>
        <Switch
          id="carpools-open"
          checked={form.open}
          onCheckedChange={(open) => setForm((prev) => ({ ...prev, open }))}
        />
      </Field>

      {carpoolQuestions.length > 0 && (
        <Field>
          <FieldLabel htmlFor="carpools-questionId">
            Carpool question
          </FieldLabel>
          <Select
            value={form.questionId || NO_CARPOOL_QUESTION}
            onValueChange={(value) =>
              setForm((prev) => ({
                ...prev,
                questionId:
                  value === NO_CARPOOL_QUESTION || value === null
                    ? ""
                    : String(value),
                ownWayOptionId: "",
              }))
            }
          >
            <SelectTrigger id="carpools-questionId" className="w-full">
              <SelectValue>
                {(value: string) =>
                  carpoolQuestions.find(({ id }) => id === value)?.prompt ??
                  "None"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_CARPOOL_QUESTION}>None</SelectItem>
              {carpoolQuestions.map((question) => (
                <SelectItem key={question.id} value={question.id}>
                  {question.prompt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            Asked on the form&apos;s Getting there step, with any questions that
            follow from it. A single choice asked of everybody.
          </FieldDescription>
        </Field>
      )}

      {carpoolQuestion && (
        <Field>
          <FieldLabel htmlFor="carpools-ownWayOptionId" required>
            Answer that means they&apos;ll get there themselves
          </FieldLabel>
          <Select
            value={form.ownWayOptionId || null}
            onValueChange={(value) =>
              setForm((prev) => ({
                ...prev,
                ownWayOptionId: String(value ?? ""),
              }))
            }
          >
            <SelectTrigger id="carpools-ownWayOptionId" className="w-full">
              <SelectValue placeholder="Choose one">
                {(value: string | null) =>
                  carpoolQuestion.options.find(({ id }) => id === value)
                    ?.label ?? "Choose one"
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {offeredOptions(carpoolQuestion).map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            Shown as “{OWN_WAY_LABEL}”, and saved for anybody who takes the
            partner ride.
          </FieldDescription>
        </Field>
      )}

      {choices.length > 0 && (
        <Field>
          <FieldLabel htmlFor="carpools-seatsQuestionId">
            Seats come from
          </FieldLabel>
          <Select
            value={form.seatsQuestionId || NO_SEATS_QUESTION}
            onValueChange={(value) =>
              setForm((prev) => ({
                ...prev,
                seatsQuestionId:
                  value === NO_SEATS_QUESTION || value === null
                    ? ""
                    : String(value),
              }))
            }
          >
            <SelectTrigger id="carpools-seatsQuestionId" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_SEATS_QUESTION}>
                Typed for each car
              </SelectItem>
              {choices.map((question) => (
                <SelectItem key={question.id} value={question.id}>
                  {question.prompt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            A number question whose answer fills in a new car&apos;s seats when
            its driver is chosen.
          </FieldDescription>
        </Field>
      )}

      <Field>
        <FieldLabel htmlFor="carpools-noticeMode">
          Carpool cost notice
        </FieldLabel>
        <Select
          value={form.noticeMode}
          onValueChange={(value) =>
            setForm((prev) => ({
              ...prev,
              noticeMode: (value ?? "organization") as CarpoolNoticeMode,
            }))
          }
        >
          <SelectTrigger id="carpools-noticeMode" className="w-full">
            <SelectValue>
              {(value: CarpoolNoticeMode) => CARPOOL_NOTICE_MODE_LABELS[value]}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(
              Object.keys(CARPOOL_NOTICE_MODE_LABELS) as CarpoolNoticeMode[]
            ).map((mode) => (
              <SelectItem key={mode} value={mode}>
                {CARPOOL_NOTICE_MODE_LABELS[mode]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <FieldDescription>
          How carpool costs are shared, shown on the registration form, the
          confirmation and reminder emails, and wherever registrants see their
          car. Your organization&apos;s notice is edited in Site content.
        </FieldDescription>
      </Field>

      {form.noticeMode === "custom" && (
        <Field>
          <FieldLabel htmlFor="carpools-noticeText">
            This event&apos;s notice
          </FieldLabel>
          <Textarea
            id="carpools-noticeText"
            rows={4}
            maxLength={EVENT_CARPOOL_NOTICE_MAX_LENGTH}
            value={form.noticeText}
            onChange={(changeEvent) =>
              setForm((prev) => ({
                ...prev,
                noticeText: changeEvent.target.value,
              }))
            }
          />
          <FieldDescription>
            Separate paragraphs with a blank line. Keep saying that the people
            in a car see each other&apos;s first name and Instagram handle.
          </FieldDescription>
        </Field>
      )}
    </EventCardSettingsDialog>
  );
}
