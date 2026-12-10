"use client";

import { FormEvent, useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  assignRoleAction,
  createInviteLinkAction,
  createPendingGrantAction,
  revokePendingGrantAction,
} from "../../administration/users/actions";
import {
  InviteLinkDialog,
  PendingGrantStatusBadge,
} from "../../administration/users/pending-grant-ui";
import type {
  PendingGrant,
  PortalRoleOption,
} from "../../administration/users/users-shared";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { runAction } from "@/components/portal/action-toast";
import {
  formatInstantDate,
  formatRoleLabel,
  roleDisplayName,
  type RoleLabels,
} from "@/lib/format";
import type { PersonAccount } from "./person-account";

/**
 * Portal access, given from the person record (#1978) rather than by retyping
 * the person's email and name in Administration › Users.
 *
 * No access model of its own: every write is one of Administration's actions,
 * each gated on `administration:manage` and refused in the demo tenant, so the
 * card only decides which of them fits the record in front of it.
 *
 * - A website account gets a role on the account it already has.
 * - No account, but a grant staged for the record's email: that grant, with
 *   its invite link and Revoke.
 * - No account and nothing staged: stage one, then mint its link.
 * - No account and no email: nothing to stage a grant *for*, said as much.
 *
 * Rendered only for a reader with `administration:manage`; the card leaves it
 * out for everyone else.
 */
export function PortalAccessActions({
  personName,
  personEmail,
  account,
  hasPortalAccess,
  roles,
  roleLabels,
  pendingGrants,
}: {
  personName: string | null;
  /** The record's own address: what a staged grant is claimed by. */
  personEmail: string | null;
  account: PersonAccount | null;
  hasPortalAccess: boolean;
  roles: PortalRoleOption[];
  roleLabels: RoleLabels;
  /** Unclaimed grants staged for `personEmail`, already filtered. */
  pendingGrants: PendingGrant[];
}) {
  // Changing the roles of an account that already opens the portal stays in
  // Administration, which the card links to.
  if (account && hasPortalAccess) return null;

  if (account) {
    return (
      <AssignRoleToAccount
        account={account}
        personName={personName}
        roles={roles}
      />
    );
  }

  if (pendingGrants.length > 0) {
    return (
      <StagedGrants
        grants={pendingGrants}
        personName={personName}
        roleLabels={roleLabels}
      />
    );
  }

  if (!personEmail?.trim()) {
    return (
      <div className="flex flex-col gap-2">
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled
            focusableWhenDisabled
            aria-describedby="portal-access-needs-email"
          >
            Give portal access
          </Button>
        </div>
        <p id="portal-access-needs-email" className="app-muted text-xs">
          An email is needed to give portal access. Add one in the Profile card
          with Edit.
        </p>
      </div>
    );
  }

  return (
    <StageGrant
      personName={personName}
      personEmail={personEmail.trim()}
      roles={roles}
    />
  );
}

function RoleSelect({
  id,
  roles,
  value,
  onChange,
  disabled,
}: {
  id: string;
  roles: PortalRoleOption[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <Select
      value={value}
      onValueChange={(next) => onChange(next ?? "")}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder="Choose a role">
          {(name: string) => {
            const role = roles.find((option) => option.name === name);
            return role ? roleDisplayName(role) : "Choose a role";
          }}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {roles.map((option) => (
          <SelectItem key={option.id} value={option.name}>
            {roleDisplayName(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** No account yet: stage a grant for the record's email, then mint its link. */
function StageGrant({
  personName,
  personEmail,
  roles,
}: {
  personName: string | null;
  personEmail: string;
  roles: PortalRoleOption[];
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState("");
  const [name, setName] = useState(personName ?? "");
  const [error, setError] = useState<string | null>(null);
  /** Set once staged: the dialog's second step offers the invite link. */
  const [stagedId, setStagedId] = useState<string | null>(null);
  const [invite, setInvite] = useState<{
    recipient: string;
    link: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  function start() {
    setRole("");
    setName(personName ?? "");
    setError(null);
    setStagedId(null);
    setOpen(true);
  }

  function stage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      await runAction(() => createPendingGrantAction(personEmail, role, name), {
        success: `Access staged for ${personEmail}.`,
        onError: setError,
        onSuccess: (result) => setStagedId(result.id),
      });
    });
  }

  function mintLink() {
    if (!stagedId) return;
    setError(null);
    startTransition(async () => {
      const result = await createInviteLinkAction(stagedId);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setOpen(false);
      setInvite({ recipient: name.trim() || personEmail, link: result.link });
    });
  }

  function close(next: boolean) {
    if (next) return;
    setOpen(false);
    // The staged grant replaces this button on the card.
    if (stagedId) router.refresh();
  }

  return (
    <>
      <div>
        <Button type="button" variant="outline" size="sm" onClick={start}>
          Give portal access
        </Button>
      </div>

      <Dialog open={open} onOpenChange={close}>
        <DialogContent>
          {stagedId ? (
            <>
              <DialogHeader>
                <DialogTitle>Access staged</DialogTitle>
                <DialogDescription>
                  {personEmail} gets this role the first time they sign in, and
                  their account is linked to this record. Create an invite link
                  to send them, or come back to it from this card.
                </DialogDescription>
              </DialogHeader>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => close(false)}
                >
                  Done
                </Button>
                <Button type="button" disabled={isPending} onClick={mintLink}>
                  {isPending ? (
                    <>
                      <Spinner /> Creating...
                    </>
                  ) : (
                    "Create invite link"
                  )}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form onSubmit={stage} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Give portal access</DialogTitle>
                <DialogDescription>
                  Stages a role for this email. It is granted when they first
                  sign in, the same as Pending access in Administration › Users.
                </DialogDescription>
              </DialogHeader>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
                  <Input id={`${id}-email`} value={personEmail} readOnly />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
                  <RoleSelect
                    id={`${id}-role`}
                    roles={roles}
                    value={role}
                    onChange={setRole}
                    disabled={isPending}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-name`}>
                    Name (optional)
                  </FieldLabel>
                  <Input
                    id={`${id}-name`}
                    value={name}
                    disabled={isPending}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Field>
              </FieldGroup>
              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}
              <DialogFooter>
                <Button type="submit" disabled={!role || isPending}>
                  {isPending ? (
                    <>
                      <Spinner /> Staging...
                    </>
                  ) : (
                    "Stage access"
                  )}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} />
    </>
  );
}

/** Grants already staged for the record's email, managed in place. */
function StagedGrants({
  grants,
  personName,
  roleLabels,
}: {
  grants: PendingGrant[];
  personName: string | null;
  roleLabels: RoleLabels;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PendingGrant | null>(null);
  const [invite, setInvite] = useState<{
    recipient: string;
    link: string;
  } | null>(null);
  const [isPending, startTransition] = useTransition();

  function mintLink(grant: PendingGrant) {
    setError(null);
    startTransition(async () => {
      const result = await createInviteLinkAction(grant.id);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setInvite({
        recipient: grant.name ?? personName ?? grant.email,
        link: result.link,
      });
      router.refresh();
    });
  }

  function revoke() {
    if (!revokeTarget) return;
    const target = revokeTarget;
    setError(null);
    startTransition(async () => {
      await runAction(() => revokePendingGrantAction(target.id), {
        success: `Pending access for ${target.email} revoked.`,
        onError: (message) => {
          setRevokeTarget(null);
          setError(message);
        },
        onSuccess: () => {
          setRevokeTarget(null);
          router.refresh();
        },
      });
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3" aria-label="Staged portal access">
        {grants.map((grant) => (
          <li key={grant.id} className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">
                {formatRoleLabel(grant.roles.name, roleLabels)}
              </Badge>
              <PendingGrantStatusBadge grant={grant} />
            </div>
            <p className="app-muted text-xs">
              {grant.invited_at
                ? `Invited ${formatInstantDate(grant.invited_at)}`
                : `Staged ${formatInstantDate(grant.created_at)}, no invite link yet`}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                focusableWhenDisabled
                onClick={() => mintLink(grant)}
              >
                {grant.invited_at ? "Resend invite link" : "Copy invite link"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isPending}
                focusableWhenDisabled
                onClick={() => setRevokeTarget(grant)}
              >
                Revoke
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(next) => !next && setRevokeTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke pending access?</AlertDialogTitle>
            <AlertDialogDescription>
              {revokeTarget && (
                <>
                  {revokeTarget.name ?? personName ?? revokeTarget.email} will
                  no longer receive the{" "}
                  {formatRoleLabel(revokeTarget.roles.name, roleLabels)} role
                  when they sign in.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={isPending}
              onClick={(event) => {
                event.preventDefault();
                revoke();
              }}
            >
              {isPending ? (
                <>
                  <Spinner /> Revoking...
                </>
              ) : (
                "Revoke"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <InviteLinkDialog invite={invite} onClose={() => setInvite(null)} />
    </div>
  );
}

/** A website account: give it a role directly, no invite needed. */
function AssignRoleToAccount({
  account,
  personName,
  roles,
}: {
  account: PersonAccount;
  personName: string | null;
  roles: PortalRoleOption[];
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const who = personName ?? account.email ?? "This account";

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      await runAction(() => assignRoleAction(account.user_id, role), {
        success: `${who} can now open the portal.`,
        onError: setError,
        onSuccess: () => {
          setOpen(false);
          router.refresh();
        },
      });
    });
  }

  return (
    <>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setRole("");
            setError(null);
            setOpen(true);
          }}
        >
          Give portal access
        </Button>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Give portal access</DialogTitle>
              <DialogDescription>
                {account.email ?? "This account"} already signs in to the
                website, so the role applies straight away. No invite is needed.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
              <RoleSelect
                id={`${id}-role`}
                roles={roles}
                value={role}
                onChange={setRole}
                disabled={isPending}
              />
            </Field>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <DialogFooter>
              <Button type="submit" disabled={!role || isPending}>
                {isPending ? (
                  <>
                    <Spinner /> Granting...
                  </>
                ) : (
                  "Give access"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
