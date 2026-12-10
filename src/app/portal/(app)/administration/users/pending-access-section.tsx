"use client";

import { FormEvent, useCallback, useMemo, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  PortalDataTable,
  type PortalDataTableColumn,
} from "@/components/portal/data-table";
import { formatRoleLabel, roleDisplayName, roleLabelMap } from "@/lib/format";
import {
  createInviteLinkAction,
  createPendingGrantAction,
  revokePendingGrantAction,
  type PendingGrant,
  type PortalRoleOption,
} from "./actions";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/portal/empty-state";
import { keepFocusOnRemoval } from "@/lib/focus-on-removal";
import { InviteLinkDialog, PendingGrantStatusBadge } from "./pending-grant-ui";
import {
  pendingGrantStatus,
  type TenantEventAccessEntry,
} from "./users-shared";
import type { EventAccessAreaOption } from "@/lib/auth/event-access";
import { revokeEventAccessAction } from "../../events/access-actions";
import { EventAccessAreaBadges } from "../../events/event-access-area-badges";

/**
 * A row of Pending access: a staged role, or an invite to one event (#1992).
 * Both are claimed by the same claim_pending_role_grants() at sign-in, so an
 * administrator reads them as one list.
 */
type PendingRow =
  | { kind: "role"; id: string; created_at: string; grant: PendingGrant }
  | {
      kind: "event";
      id: string;
      created_at: string;
      invite: TenantEventAccessEntry;
    };

function rowWho(row: PendingRow): string {
  return row.kind === "role"
    ? (row.grant.name ?? row.grant.email)
    : (row.invite.email ?? "");
}

export function PendingAccessSection({
  grants,
  eventInvites = [],
  eventAccessAreas = [],
  availableRoles,
}: {
  grants: PendingGrant[];
  /** Invites to single events (#1992), from list_tenant_event_access(). */
  eventInvites?: TenantEventAccessEntry[];
  eventAccessAreas?: EventAccessAreaOption[];
  availableRoles: PortalRoleOption[];
}) {
  // A grant carries the role's *name*; its wording is the tenant's (#910).
  const roleLabels = useMemo(
    () => roleLabelMap(availableRoles),
    [availableRoles],
  );
  const [error, setError] = useState<string | null>(null);
  const { isPending, runWithToast, startTransition, refreshThen } =
    useActionWithRefresh();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<PendingRow | null>(null);
  // Newest staged first, roles and event invites together.
  const rows = useMemo<PendingRow[]>(
    () =>
      [
        ...grants.map((grant): PendingRow => ({
          kind: "role",
          id: grant.id,
          created_at: grant.created_at,
          grant,
        })),
        ...eventInvites.map((invite): PendingRow => ({
          kind: "event",
          id: invite.id,
          created_at: invite.created_at,
          invite,
        })),
      ].sort((a, b) => b.created_at.localeCompare(a.created_at)),
    [grants, eventInvites],
  );
  const [inviteResult, setInviteResult] = useState<{
    recipient: string;
    link: string;
  } | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const stagedEmail = email;
    runWithToast(() => createPendingGrantAction(email, role, name), {
      success: (result) =>
        result.linkable
          ? `Access staged for ${stagedEmail}.`
          : `Access staged for ${stagedEmail}. They already have an account, so ask them to sign in with it.`,
      onError: setError,
      onSuccess: () => {
        setEmail("");
        setName("");
        setRole("");
      },
    });
  }

  function handleRevoke() {
    if (!revokeTarget) return;
    setError(null);
    const target = revokeTarget;
    runWithToast(
      () =>
        target.kind === "role"
          ? revokePendingGrantAction(target.id)
          : revokeEventAccessAction({ kind: "invite", id: target.id }),
      {
        success:
          target.kind === "role"
            ? `Pending access for ${target.grant.email} revoked.`
            : `Invitation to ${target.invite.event_name} for ${target.invite.email} withdrawn.`,
        onError: (message) => {
          setRevokeTarget(null);
          setError(message);
        },
        onSuccess: () => {
          setRevokeTarget(null);
        },
      },
    );
  }

  // Stable, so the column list below only rebuilds when something it
  // actually renders differently changes.
  const handleInvite = useCallback(
    (grant: PendingGrant) => {
      setError(null);
      startTransition(async () => {
        const result = await createInviteLinkAction(grant.id);
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setInviteResult({
          recipient: grant.name ?? grant.email,
          link: result.link,
        });
        refreshThen();
      });
    },
    [refreshThen, startTransition],
  );

  const columns = useMemo<PortalDataTableColumn<PendingRow>[]>(
    () => [
      {
        key: "email",
        label: "Email",
        // The cell falls back to the email when no name was staged, so the
        // sort follows the same rule rather than ordering on a blank name.
        sortValue: rowWho,
        cellClassName: "max-w-xs font-medium",
        render: (row) => (
          <span className="block truncate" title={rowWho(row)}>
            {rowWho(row)}
          </span>
        ),
      },
      {
        key: "kind",
        label: "Kind",
        hideBelow: "sm",
        sortValue: (row) =>
          row.kind === "role" ? "Role" : `Event: ${row.invite.event_name}`,
        cellClassName: "max-w-xs",
        render: (row) =>
          row.kind === "role" ? (
            "Role"
          ) : (
            <span className="block truncate">
              Event:{" "}
              <Link
                href={`/portal/events/${row.invite.event_id}?tab=access`}
                className="hover:underline"
              >
                {row.invite.event_name}
              </Link>
            </span>
          ),
      },
      {
        key: "access",
        label: "Access",
        sortValue: (row) =>
          row.kind === "role"
            ? formatRoleLabel(row.grant.roles.name, roleLabels)
            : row.invite.level,
        render: (row) =>
          row.kind === "role" ? (
            formatRoleLabel(row.grant.roles.name, roleLabels)
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span>{row.invite.level === "manage" ? "Manage" : "View"}</span>
              <EventAccessAreaBadges
                grantAreas={row.invite.areas}
                areas={eventAccessAreas}
              />
            </div>
          ),
      },
      {
        key: "status",
        label: "Status",
        // On the word, not the raw column: "Expired" is a live reading of
        // `expires_at`, and the stored status would file those under Pending.
        // An event invite is deleted when claimed, so a listed one is pending.
        sortValue: (row) =>
          row.kind === "role" ? pendingGrantStatus(row.grant) : "Pending",
        render: (row) =>
          row.kind === "role" ? (
            <PendingGrantStatusBadge grant={row.grant} />
          ) : (
            <Badge variant="secondary">Pending</Badge>
          ),
      },
      {
        key: "actions",
        label: "Actions",
        srOnlyLabel: true,
        headClassName: "w-0",
        render: (row) =>
          (row.kind === "event" || row.grant.status === "pending") && (
            <div className="flex justify-end gap-2">
              {/* An event invite's link went out with its email when it was
                  given; a new one is the event's Access card's to send. */}
              {row.kind === "role" && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isPending}
                  focusableWhenDisabled
                  onClick={() => handleInvite(row.grant)}
                >
                  {row.grant.invited_at ? "Resend link" : "Invite"}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isPending}
                focusableWhenDisabled
                ref={keepFocusOnRemoval}
                onClick={() => setRevokeTarget(row)}
              >
                Revoke
              </Button>
            </div>
          ),
      },
    ],
    [isPending, handleInvite, roleLabels, eventAccessAreas],
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Pending access</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="flex-1 min-w-48">
              <Input
                type="email"
                placeholder="name@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>
            <div className="flex-1 min-w-40">
              <Input
                type="text"
                placeholder="Name (optional)"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <Select
              value={role}
              onValueChange={(value) => setRole(value ?? "")}
            >
              <SelectTrigger className="h-9 w-40" aria-label="Grant role">
                <SelectValue placeholder="Role" />
              </SelectTrigger>
              <SelectContent>
                {availableRoles.map((option) => (
                  <SelectItem key={option.id} value={option.name}>
                    {roleDisplayName(option)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="submit"
              disabled={!email.trim() || !role || isPending}
            >
              Stage access
            </Button>
          </form>

          {rows.length === 0 && (
            <EmptyState
              title="No pending access staged"
              description="Enter an email and role above and choose Stage access, then share the invite link it produces."
            />
          )}
        </CardContent>

        {/* A content block of its own so the table runs to the card's edges,
            the way every other portal table does, while the form above keeps
            its padding. */}
        {rows.length > 0 && (
          <CardContent className="px-0">
            <PortalDataTable
              columns={columns}
              rows={rows}
              getRowKey={(row) => `${row.kind}:${row.id}`}
              // No default sort: the query returns newest staged first, and
              // there is no created-at column to hang the arrow on, so the
              // list keeps that order until the reader picks another.
              emptyMessage="No pending access to show."
              // The card around this section is the surface already.
              shell="bare"
            />
          </CardContent>
        )}
      </Card>

      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(next) => !next && setRevokeTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke pending access?</AlertDialogTitle>
            <AlertDialogDescription>
              {revokeTarget?.kind === "role" && (
                <>
                  {rowWho(revokeTarget)} will no longer receive the{" "}
                  {formatRoleLabel(revokeTarget.grant.roles.name, roleLabels)}{" "}
                  role when they sign in.
                </>
              )}
              {revokeTarget?.kind === "event" && (
                <>
                  {rowWho(revokeTarget)} will no longer get access to{" "}
                  {revokeTarget.invite.event_name} when they sign in, and their
                  sign-in link no longer gives access to it.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleRevoke}
              disabled={isPending}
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

      <InviteLinkDialog
        invite={inviteResult}
        onClose={() => setInviteResult(null)}
      />
    </div>
  );
}
