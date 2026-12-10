import type { Metadata } from "next";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  getCurrentUserPermissions,
  hasPermission,
} from "@/lib/auth/permissions";
import { Card, CardContent } from "@/components/ui/card";
import { UsersScopeNote } from "./users-scope-note";
import { UsersTable } from "./users-table";
import { PendingAccessSection } from "./pending-access-section";
import { SupportAccessSection } from "./support-access-section";
import {
  canManageSupportAccessAction,
  listUsersAction,
  listRolesAction,
  listPendingGrantsAction,
  listSupportGrantsAction,
  listTenantEventAccessAction,
} from "./actions";

export const metadata: Metadata = {
  title: "Users",
};

export default async function UsersPage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [
    result,
    rolesResult,
    pendingResult,
    supportResult,
    canManageSupport,
    permissions,
    eventAccessResult,
  ] = await Promise.all([
    listUsersAction(),
    listRolesAction(),
    listPendingGrantsAction(),
    listSupportGrantsAction(),
    canManageSupportAccessAction(),
    getCurrentUserPermissions(supabase),
    listTenantEventAccessAction(),
  ]);
  const availableRoles = "data" in rolesResult ? rolesResult.data : [];
  // Null when it could not be read: the table then shows roles alone rather
  // than calling a guest "No access" (#1992).
  const eventAccess =
    "data" in eventAccessResult ? eventAccessResult.data : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-fit">
          <h1 className="brand-display text-4xl font-semibold tracking-brand sm:text-5xl">
            Users
          </h1>
          <div className="rainbow-accent mt-3 w-full" />
        </div>
      </div>

      <UsersScopeNote
        canViewWebsiteAccounts={hasPermission(
          permissions,
          "constituent_claims",
          "view",
        )}
      />

      <div className="mt-6 space-y-6">
        {"error" in eventAccessResult && (
          <Card>
            <CardContent className="app-muted text-sm">
              {eventAccessResult.error}
            </CardContent>
          </Card>
        )}

        {"error" in result ? (
          <Card>
            <CardContent className="app-muted text-sm">
              {result.error}
            </CardContent>
          </Card>
        ) : (
          <UsersTable
            users={result.data}
            currentUserId={user?.id ?? null}
            availableRoles={availableRoles}
            eventAccess={eventAccess}
          />
        )}

        {"error" in pendingResult ? (
          <Card>
            <CardContent className="app-muted text-sm">
              {pendingResult.error}
            </CardContent>
          </Card>
        ) : (
          <PendingAccessSection
            grants={pendingResult.data}
            eventInvites={
              eventAccess?.entries.filter((entry) => entry.kind === "invite") ??
              []
            }
            eventAccessAreas={eventAccess?.areas ?? []}
            availableRoles={availableRoles}
          />
        )}

        {"error" in supportResult ? (
          <Card>
            <CardContent className="app-muted text-sm">
              {supportResult.error}
            </CardContent>
          </Card>
        ) : (
          <SupportAccessSection
            grants={supportResult.data}
            availableRoles={availableRoles}
            canManage={canManageSupport}
          />
        )}
      </div>
    </>
  );
}
