import { describe, expect, mock, test } from "bun:test";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EventAccessAreaOption } from "@/lib/auth/event-access";
import type {
  PendingGrant,
  PortalUser,
  TenantEventAccess,
  TenantEventAccessEntry,
} from "./users-shared";

// #1992: per-event access on Administration > Users. Both action modules
// import the server-only admin client, so they are mocked wholesale.
const ok = async () => ({ success: true }) as const;
const revokeEventAccessMock = mock(
  async (_entry: {
    kind: "grant" | "invite";
    id: string;
  }): Promise<{ error: string } | { success: true }> => ({ success: true }),
);

mock.module("./actions", () => ({
  assignRoleAction: ok,
  deactivateUserAction: ok,
  reactivateUserAction: ok,
  removeTenantMemberAction: ok,
  revokeRoleAction: ok,
  updateUserPreferredNameAction: ok,
  createInviteLinkAction: ok,
  createPendingGrantAction: ok,
  revokePendingGrantAction: ok,
}));
mock.module("../../events/access-actions", () => ({
  revokeEventAccessAction: revokeEventAccessMock,
}));

const { UsersTable } = await import("./users-table");
const { PendingAccessSection } = await import("./pending-access-section");

function portalUser(overrides: Partial<PortalUser> = {}): PortalUser {
  return {
    user_id: "auth-1",
    email: "avery@example.test",
    full_name: "Avery Morgan",
    person_id: "person-1",
    preferred_name: null,
    person_name: "Avery Morgan",
    roles: ["admin"],
    created_at: "2026-01-01T00:00:00Z",
    deactivated_at: null,
    shared_account: false,
    ...overrides,
  };
}

function entry(
  overrides: Partial<TenantEventAccessEntry> = {},
): TenantEventAccessEntry {
  return {
    kind: "grant",
    id: "grant-1",
    event_id: "event-1",
    event_name: "Spring fair",
    event_starts_at: "2027-04-01T15:00:00Z",
    user_id: "auth-guest",
    email: "guest@example.test",
    name: "Gale Guest",
    level: "manage",
    areas: ["details", "media"],
    granted_by_name: "Avery Morgan",
    created_at: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

const areas: EventAccessAreaOption[] = [
  {
    key: "details",
    label: "Details & logistics",
    description: "",
    sensitive: false,
    offered: true,
  },
  {
    key: "media",
    label: "Media",
    description: "",
    sensitive: false,
    offered: false,
  },
];

const admin = portalUser();
const guest = portalUser({
  user_id: "auth-guest",
  email: "guest@example.test",
  full_name: "Gale Guest",
  person_id: null,
  person_name: null,
  roles: [],
});
const nobody = portalUser({
  user_id: "auth-none",
  email: "nobody@example.test",
  full_name: "Noel Nobody",
  person_id: null,
  person_name: null,
  roles: [],
});

const eventAccess: TenantEventAccess = {
  entries: [
    entry(),
    entry({ id: "grant-2", event_id: "event-2", event_name: "Fall gala" }),
    entry({
      kind: "invite",
      id: "invite-1",
      user_id: null,
      email: "partner@example.test",
      name: null,
    }),
  ],
  areas,
};

function renderTable() {
  return render(
    <UsersTable
      users={[admin, guest, nobody]}
      currentUserId={null}
      availableRoles={[]}
      eventAccess={eventAccess}
    />,
  );
}

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest("tr") as HTMLElement;
}

describe("Users: event access", () => {
  test("a guest shows its event access instead of No access", () => {
    renderTable();
    const guestRow = within(rowOf("Gale Guest"));
    expect(
      guestRow.getByRole("button", {
        name: "Event access for Gale Guest: 2 events",
      }),
    ).toHaveTextContent("Event access · 2");
    expect(guestRow.queryByText("No access")).not.toBeInTheDocument();
    expect(
      within(rowOf("Noel Nobody")).getByText("No access"),
    ).toBeInTheDocument();
  });

  test("the panel lists each event with a link to its Access card", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(
      screen.getByRole("button", { name: /Event access for Gale Guest/ }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("link", { name: "Spring fair" }),
    ).toHaveAttribute("href", "/portal/events/event-1?tab=access");
    expect(
      within(dialog).getByRole("link", { name: "Fall gala" }),
    ).toBeInTheDocument();
    // An area the organization stopped offering is struck through.
    expect(within(dialog).getAllByText("Media")[0]).toHaveClass("line-through");
  });

  test("Remove takes the grant away after confirming", async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(
      screen.getByRole("button", { name: /Event access for Gale Guest/ }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: "Remove access to Spring fair",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(revokeEventAccessMock).toHaveBeenCalled());
    expect(revokeEventAccessMock.mock.calls[0][0]).toMatchObject({
      kind: "grant",
      id: "grant-1",
    });
  });

  test("the Access filter narrows the table", async () => {
    const user = userEvent.setup();
    renderTable();

    await user.click(screen.getByRole("button", { name: "Event access only" }));
    expect(screen.getByText("Gale Guest")).toBeInTheDocument();
    expect(screen.queryByText("Avery Morgan")).not.toBeInTheDocument();
    expect(screen.queryByText("Noel Nobody")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "No access" }));
    expect(screen.getByText("Noel Nobody")).toBeInTheDocument();
    expect(screen.queryByText("Gale Guest")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Has roles" }));
    expect(screen.getAllByText("Avery Morgan").length).toBeGreaterThan(0);
    expect(screen.queryByText("Gale Guest")).not.toBeInTheDocument();
  });

  test("without the event access list, no account is called a guest", () => {
    render(
      <UsersTable
        users={[guest]}
        currentUserId={null}
        availableRoles={[]}
        eventAccess={null}
      />,
    );
    expect(
      screen.queryByRole("button", { name: /Event access for/ }),
    ).not.toBeInTheDocument();
  });
});

describe("Pending access: event invites", () => {
  const roleGrant: PendingGrant = {
    id: "role-1",
    email: "robin@example.test",
    name: "Robin",
    status: "pending",
    expires_at: null,
    created_at: "2026-10-01T00:00:00Z",
    invited_at: null,
    roles: { name: "volunteer" },
  };
  const invite = eventAccess.entries[2];

  test("lists an event invite beside staged roles, with its kind and level", () => {
    render(
      <PendingAccessSection
        grants={[roleGrant]}
        eventInvites={[invite]}
        eventAccessAreas={areas}
        availableRoles={[]}
      />,
    );
    const inviteRow = within(rowOf("partner@example.test"));
    expect(
      inviteRow.getByRole("link", { name: "Spring fair" }),
    ).toHaveAttribute("href", "/portal/events/event-1?tab=access");
    expect(inviteRow.getByText("Manage")).toBeInTheDocument();
    // No link to resend from here: the invite's own email carried it.
    expect(
      inviteRow.queryByRole("button", { name: "Invite" }),
    ).not.toBeInTheDocument();
    expect(within(rowOf("Robin")).getByText("Role")).toBeInTheDocument();
  });

  test("Revoke withdraws the event invite", async () => {
    const user = userEvent.setup();
    revokeEventAccessMock.mockClear();
    render(
      <PendingAccessSection
        grants={[]}
        eventInvites={[invite]}
        eventAccessAreas={areas}
        availableRoles={[]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Spring fair");
    await user.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() =>
      expect(revokeEventAccessMock).toHaveBeenCalledWith({
        kind: "invite",
        id: "invite-1",
      }),
    );
  });
});
