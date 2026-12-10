"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { ArrowLeft, Eye } from "lucide-react";
import { updateContactMessageStatusAction } from "./actions";
import {
  CONTACT_MESSAGE_STATUSES,
  MESSAGE_PARAM,
  type ContactMessage,
  type ContactMessageStatus,
} from "./message-types";
import { contactTopicLabel } from "@/lib/contact-topics";
import { useLexicon } from "@/components/lexicon-context";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { ReadOnlyField } from "@/components/ui/read-only-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/format";
import { useDeepLinkedSheet } from "@/components/portal/use-deep-linked-sheet";
import { RecordMessages } from "@/components/portal/record-messages";
import {
  ClaimRowActions,
  ClaimedByCell,
} from "@/components/portal/queue-claims";
import {
  messagingDisabledReason,
  type MessageActor,
  type RecordMessageRow,
} from "@/lib/outbound-messages";
import { ContactMessageReplyActions } from "./message-reply-actions";

export function MessageDetailsSheet({
  message,
  canManage,
  claim,
  messages,
  messageActors,
  replyTo,
  orgEmailEnabled,
  defaultOpen = false,
}: {
  message: ContactMessage;
  canManage: boolean;
  /** The row's claim controls (#1670), the same ones the list row offers. */
  claim: ComponentProps<typeof ClaimRowActions>;
  /** What has been sent in reply to this message from the portal (#1204). */
  messages: RecordMessageRow[];
  messageActors: MessageActor[];
  /** The tenant's Reply-To, so the composer can say where a reply lands. */
  replyTo: string | null;
  orgEmailEnabled: boolean;
  /** True when `?message=` names this row. */
  defaultOpen?: boolean;
}) {
  const lexicon = useLexicon();
  // Arriving on a deep link marks the message read through the effect below,
  // exactly as clicking the row would -- which is the right reading: someone
  // followed the notification and is looking at it.
  const { open, onOpenChange } = useDeepLinkedSheet(MESSAGE_PARAM, defaultOpen);
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function changeStatus(status: ContactMessageStatus, refresh: boolean) {
    startTransition(async () => {
      if (refresh) setError(null);
      const result = await updateContactMessageStatusAction(message.id, status);
      if ("error" in result) {
        if (refresh) setError(result.error);
        return;
      }
      // `refresh` is false only for the automatic mark-as-read on open, which
      // isn't a user action and shouldn't be announced as one.
      if (refresh) {
        toast.success("Message status updated.");
        refreshThen();
      }
    });
  }

  // Opening a new message marks it read automatically -- staff shouldn't
  // have to make a separate click just to acknowledge they've seen it.
  useEffect(() => {
    if (open && canManage && message.status === "new") {
      changeStatus("read", false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <SheetTrigger
          render={
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`View message from ${message.name}`}
                />
              }
            />
          }
        >
          <Eye />
        </SheetTrigger>
        <TooltipContent>{`View message from ${message.name}`}</TooltipContent>
      </Tooltip>
      <SheetContent side="right" showCloseButton={false}>
        <SheetHeader className="flex-row items-start gap-2 space-y-0">
          <Tooltip>
            <SheetClose
              render={
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Close"
                    />
                  }
                />
              }
            >
              <ArrowLeft />
            </SheetClose>
            <TooltipContent>Close</TooltipContent>
          </Tooltip>
          <div className="flex flex-1 flex-col gap-0.5">
            <SheetTitle>Contact message</SheetTitle>
            <SheetDescription>
              Submitted {formatDateTime(message.created_at)}
            </SheetDescription>
          </div>
        </SheetHeader>

        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <FieldGroup>
            <ReadOnlyField label="Name" htmlFor="message-name">
              {message.name}
            </ReadOnlyField>
            <ReadOnlyField label="Email" htmlFor="message-email">
              {message.email}
            </ReadOnlyField>
            <ReadOnlyField label="Topic" htmlFor="message-topic">
              {contactTopicLabel(message.topic, lexicon)}
            </ReadOnlyField>
            <ReadOnlyField label="Message" htmlFor="message-body">
              <span className="whitespace-pre-wrap">{message.message}</span>
            </ReadOnlyField>

            {canManage ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">Status</span>
                <Select
                  value={message.status}
                  onValueChange={(value) =>
                    value && changeStatus(value as ContactMessageStatus, true)
                  }
                  disabled={isPending}
                >
                  <SelectTrigger aria-label="Message status">
                    {isPending ? <Spinner /> : null}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CONTACT_MESSAGE_STATUSES.map((status) => (
                      <SelectItem
                        key={status}
                        value={status}
                        className="capitalize"
                      >
                        {status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <ReadOnlyField label="Status" htmlFor="message-status">
                {message.status}
              </ReadOnlyField>
            )}

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Claimed by</span>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <ClaimedByCell claimant={message.claimant} />
                <ClaimRowActions {...claim} />
              </div>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </FieldGroup>

          {canManage ? (
            <section className="mt-6 flex flex-col gap-3">
              <h3 className="app-muted text-sm font-semibold">Replies</h3>
              <ContactMessageReplyActions
                contactMessageId={message.id}
                senderName={message.name}
                toEmail={message.email}
                topicLabel={contactTopicLabel(message.topic, lexicon)}
                replyTo={replyTo}
                disabledReason={messagingDisabledReason(
                  orgEmailEnabled,
                  message.email,
                  "This message has no email address to reply to.",
                )}
              />
              <RecordMessages
                messages={messages}
                actors={messageActors}
                emptyMessage="Nothing has been sent in reply from the portal. Replying here does not change the message's status — mark it resolved yourself once it is handled."
              />
            </section>
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
