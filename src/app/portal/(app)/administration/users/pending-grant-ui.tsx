"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { pendingGrantStatus, type PendingGrant } from "./users-shared";

/**
 * The pieces of a staged grant that Administration's Pending access table and
 * the person record's Account card both render (#1978), so a grant reads the
 * same wherever it is shown.
 */

const STATUS_BADGE_VARIANT = {
  Expired: "outline",
  Pending: "secondary",
  Claimed: "default",
  Revoked: "outline",
} as const;

export function PendingGrantStatusBadge({ grant }: { grant: PendingGrant }) {
  const label = pendingGrantStatus(grant);
  return <Badge variant={STATUS_BADGE_VARIANT[label]}>{label}</Badge>;
}

/**
 * A minted invite link, to copy and pass on by hand. No email is sent: the
 * link is a sign-in, and who receives it is the admin's call.
 */
export function InviteLinkDialog({
  invite,
  onClose,
}: {
  /** Open while set: who the link is for, and the link. */
  invite: { recipient: string; link: string } | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!invite) return;
    await navigator.clipboard.writeText(invite.link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <Dialog
      open={invite !== null}
      onOpenChange={(next) => {
        if (!next) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite link for {invite?.recipient}</DialogTitle>
          <DialogDescription>
            No email is sent automatically — copy this link and share it with
            them directly. It expires in about an hour.
          </DialogDescription>
        </DialogHeader>
        <Input readOnly aria-label="Invite link" value={invite?.link ?? ""} />
        <DialogFooter>
          <Button type="button" onClick={copy}>
            {copied ? "Copied" : "Copy link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
