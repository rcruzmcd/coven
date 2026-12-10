import { beforeEach, describe, expect, mock, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as PeopleActions from "../actions";
import type { PersonAccount } from "./person-account";
import type {
  PendingGrant,
  PortalRoleOption,
} from "../../administration/users/users-shared";
import { focusedName } from "../../../../../../test/focused";

const unlinkMock = mock<
  (personId: string) => Promise<{ error: string } | { success: true }>
>(async () => ({ success: true }));

mock.module("../actions", () => ({
  ...PeopleActions,
  unlinkPersonAccountAction: unlinkMock,
}));

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {} }),
}));

// Mocked wholesale rather than spread over the real module: it imports the
// server-only Supabase admin client, which throws in a client module graph.
type Result = { error: string } | { success: true };
const createGrantMock = mock<
  (
    email: string,
    role: string,
    name: string,
  ) => Promise<
    { error: string } | { success: true; id: string; linkable: boolean }
  >
>(async () => ({ success: true, id: "grant-new", linkable: true }));
const createInviteMock = mock<
  (
    grantId: string,
  ) => Promise<{ error: string } | { success: true; link: string }>
>(async () => ({ success: true, link: "https://example.test/invite" }));
const revokeGrantMock = mock<(grantId: string) => Promise<Result>>(
  async () => ({ success: true }),
);
const assignRoleMock = mock<(userId: string, role: string) => Promise<Result>>(
  async () => ({ success: true }),
);
mock.module("../../administration/users/actions", () => ({
  createPendingGrantAction: createGrantMock,
  createInviteLinkAction: createInviteMock,
  revokePendingGrantAction: revokeGrantMock,
  assignRoleAction: assignRoleMock,
}));

// A save refreshes the route before the surface settles (#1951), one more
// render than a slow CI runner fits in the default 1s.
const SETTLE = { timeout: 4_000 };

const { AccountCard } = await import("./account-card");

const websiteAccount: PersonAccount = {
  user_id: "auth-1",
  email: "robin.ashford@gmail.example",
  roles: [],
  created_at: null,
  deactivated_at: null,
  source: "directory",
};

const staffAccount: PersonAccount = {
  user_id: "auth-2",
  email: "robin@example.test",
  roles: ["admin"],
  created_at: "2026-01-04T10:00:00.000Z",
  deactivated_at: null,
  source: "administration",
};

function renderCard({
  account,
  hasPortalAccess = false,
  canUnlinkAccount = true,
}: {
  account: PersonAccount | null;
  hasPortalAccess?: boolean;
  canUnlinkAccount?: boolean;
}) {
  return render(
    <AccountCard
      personId="p1"
      personName="Robin Ashford"
      account={account}
      hasPortalAccess={hasPortalAccess}
      linkable={[]}
      roleLabels={{}}
      notificationEmail={null}
      notificationEmailPending={null}
      canManagePerson={false}
      canUnlinkAccount={canUnlinkAccount}
    />,
  );
}

/**
 * #1193. Unlinking is the one write this card gained, and the one act in the
 * whole constituent area with a consequence a person will notice: they stop
 * seeing their own history at /my. So what it is offered for, and what it is
 * not, is the thing worth pinning.
 */
describe("AccountCard unlink", () => {
  beforeEach(() => {
    unlinkMock.mockClear();
    unlinkMock.mockImplementation(async () => ({ success: true }));
  });

  test("is offered for a website account, and says what the person loses", async () => {
    renderCard({ account: websiteAccount });

    expect(screen.getByText("Website account")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Unlink account" }),
    );

    expect(
      screen.getByText(/Unlink this account from Robin Ashford\?/),
    ).toBeInTheDocument();
    expect(screen.getByText(/at \/my/)).toBeInTheDocument();
    // The account survives; only the link goes.
    expect(screen.getByText(/is not\s+deleted/)).toBeInTheDocument();
  });

  test("runs only once the reader confirms", async () => {
    renderCard({ account: websiteAccount });

    await userEvent.click(
      screen.getByRole("button", { name: "Unlink account" }),
    );
    expect(unlinkMock).not.toHaveBeenCalled();

    const confirm = screen
      .getAllByRole("button", { name: "Unlink account" })
      .at(-1)!;
    await userEvent.click(confirm);
    expect(unlinkMock).toHaveBeenCalledWith("p1");
  });

  // The RPC refuses this outright, so the button is absent rather than present
  // and failing: a staffer's link is what the portal identifies them by, and
  // removing it belongs to Administration > Users.
  test("is not offered for an account that can open the portal", () => {
    renderCard({ account: staffAccount, hasPortalAccess: true });

    expect(screen.getByText("Portal access")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Unlink account" }),
    ).not.toBeInTheDocument();
  });

  test("is not offered to a reader who cannot review claims", () => {
    renderCard({ account: websiteAccount, canUnlinkAccount: false });

    expect(
      screen.queryByRole("button", { name: "Unlink account" }),
    ).not.toBeInTheDocument();
  });

  // Administration's read knows whether an account is suspended; the
  // directory's read does not, and says nothing rather than claiming "Active".
  test("claims no account status it did not read", () => {
    const { rerender } = renderCard({ account: websiteAccount });
    expect(screen.queryByText("Active")).not.toBeInTheDocument();

    rerender(
      <AccountCard
        personId="p1"
        personName="Robin Ashford"
        account={staffAccount}
        hasPortalAccess
        linkable={[]}
        roleLabels={{}}
        notificationEmail={null}
        notificationEmailPending={null}
        canManagePerson={false}
        canUnlinkAccount={false}
      />,
    );
    expect(screen.getByText("Active")).toBeInTheDocument();
  });
});

// Save, Cancel and Escape all unmount the control that had focus; the pencil
// that opened the editor takes it back (#1863).
describe("AccountCard notification email editor", () => {
  function renderEditable() {
    return render(
      <AccountCard
        personId="p1"
        personName="Robin Ashford"
        account={websiteAccount}
        hasPortalAccess={false}
        linkable={[]}
        roleLabels={{}}
        notificationEmail={null}
        notificationEmailPending={null}
        canManagePerson
        canUnlinkAccount={false}
      />,
    );
  }

  test("Cancel hands focus back to the pencil", async () => {
    const user = userEvent.setup();
    renderEditable();
    await user.click(
      screen.getByRole("button", { name: "Edit notification email" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Cancel editing notification email" }),
    );
    expect(focusedName()).toBe("Edit notification email");
  });

  test("Escape hands focus back to the pencil", async () => {
    const user = userEvent.setup();
    renderEditable();
    await user.click(
      screen.getByRole("button", { name: "Edit notification email" }),
    );
    await user.keyboard("{Escape}");
    expect(focusedName()).toBe("Edit notification email");
  });
});

/**
 * #1978. Giving portal access from the record: one control per card state,
 * every write one of Administration's own actions.
 */
describe("AccountCard portal access", () => {
  const roles: PortalRoleOption[] = [
    { id: "r1", name: "volunteer", label: null, description: null },
    { id: "r2", name: "board", label: "Board member", description: null },
  ];

  const grant: PendingGrant = {
    id: "grant-1",
    email: "robin@example.test",
    name: "Robin Ashford",
    status: "pending",
    expires_at: null,
    created_at: "2026-11-02T10:00:00.000Z",
    invited_at: "2026-11-03T10:00:00.000Z",
    roles: { name: "board" },
  };

  function renderAccess({
    account = null,
    hasPortalAccess = false,
    personEmail = "robin@example.test",
    canManageAccounts = true,
    pendingGrants = [],
  }: {
    account?: PersonAccount | null;
    hasPortalAccess?: boolean;
    personEmail?: string | null;
    canManageAccounts?: boolean;
    pendingGrants?: PendingGrant[];
  } = {}) {
    return render(
      <AccountCard
        personId="p1"
        personName="Robin Ashford"
        account={account}
        hasPortalAccess={hasPortalAccess}
        linkable={[]}
        roleLabels={{ board: "Board member" }}
        notificationEmail={null}
        notificationEmailPending={null}
        canManagePerson={false}
        canUnlinkAccount={false}
        personEmail={personEmail}
        canManageAccounts={canManageAccounts}
        roles={roles}
        pendingGrants={pendingGrants}
      />,
    );
  }

  async function chooseRole(
    user: ReturnType<typeof userEvent.setup>,
    label: string,
  ) {
    await user.click(screen.getByLabelText("Role"));
    const listbox = await screen.findByRole("listbox");
    await user.click(within(listbox).getByRole("option", { name: label }));
  }

  beforeEach(() => {
    for (const m of [
      createGrantMock,
      createInviteMock,
      revokeGrantMock,
      assignRoleMock,
    ]) {
      m.mockClear();
    }
  });

  test("no account, with an email: stages a grant for the record, then mints its link", async () => {
    const user = userEvent.setup();
    renderAccess();

    await user.click(
      screen.getByRole("button", { name: "Give portal access" }),
    );
    const email = screen.getByLabelText("Email");
    expect(email).toHaveValue("robin@example.test");
    expect(email).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Name (optional)")).toHaveValue(
      "Robin Ashford",
    );
    // Nothing to stage until a role is picked.
    expect(screen.getByRole("button", { name: "Stage access" })).toBeDisabled();

    await chooseRole(user, "Board member");
    await user.click(screen.getByRole("button", { name: "Stage access" }));
    expect(createGrantMock).toHaveBeenCalledWith(
      "robin@example.test",
      "board",
      "Robin Ashford",
    );

    await user.click(
      await screen.findByRole("button", { name: "Create invite link" }, SETTLE),
    );
    expect(createInviteMock).toHaveBeenCalledWith("grant-new");
    expect(await screen.findByLabelText("Invite link", {}, SETTLE)).toHaveValue(
      "https://example.test/invite",
    );
  });

  test("an address with an account already: staged, says to sign in, offers no link (#1990)", async () => {
    createGrantMock.mockImplementationOnce(async () => ({
      success: true,
      id: "grant-new",
      linkable: false,
    }));
    const user = userEvent.setup();
    renderAccess();

    await user.click(
      screen.getByRole("button", { name: "Give portal access" }),
    );
    await chooseRole(user, "Volunteer");
    await user.click(screen.getByRole("button", { name: "Stage access" }));

    const dialog = screen.getByRole("dialog");
    expect(
      await within(dialog).findByText(/already has an account/, {}, SETTLE),
    ).toBeInTheDocument();
    expect(
      within(dialog).queryByRole("button", { name: "Create invite link" }),
    ).toBeNull();
    expect(createInviteMock).not.toHaveBeenCalled();
  });

  test("shows the action's refusal in the dialog", async () => {
    createGrantMock.mockImplementationOnce(async () => ({
      error: "Access management is turned off in the demo.",
    }));
    const user = userEvent.setup();
    renderAccess();

    await user.click(
      screen.getByRole("button", { name: "Give portal access" }),
    );
    await chooseRole(user, "Volunteer");
    await user.click(screen.getByRole("button", { name: "Stage access" }));

    expect(
      await within(screen.getByRole("dialog")).findByText(
        "Access management is turned off in the demo.",
      ),
    ).toBeInTheDocument();
  });

  test("no account and no email: disabled, and says where to add one", () => {
    renderAccess({ personEmail: null });

    const button = screen.getByRole("button", { name: "Give portal access" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText(/An email is needed/)).toBeInTheDocument();
    expect(screen.getByText(/Profile card/)).toBeInTheDocument();
  });

  test("a staged grant shows in place of the button, with its link and Revoke", async () => {
    const user = userEvent.setup();
    renderAccess({ pendingGrants: [grant] });

    expect(
      screen.queryByRole("button", { name: "Give portal access" }),
    ).not.toBeInTheDocument();
    const staged = screen.getByRole("list", { name: "Staged portal access" });
    expect(within(staged).getByText("Board member")).toBeInTheDocument();
    expect(within(staged).getByText("Pending")).toBeInTheDocument();
    expect(within(staged).getByText(/^Invited /)).toBeInTheDocument();

    await user.click(
      within(staged).getByRole("button", { name: "Resend invite link" }),
    );
    expect(createInviteMock).toHaveBeenCalledWith("grant-1");

    await user.keyboard("{Escape}");
    await user.click(within(staged).getByRole("button", { name: "Revoke" }));
    expect(revokeGrantMock).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Revoke",
      }),
    );
    expect(revokeGrantMock).toHaveBeenCalledWith("grant-1");
  });

  test("an expired grant is badged as such", () => {
    renderAccess({
      pendingGrants: [
        { ...grant, expires_at: "2020-01-01T00:00:00.000Z", invited_at: null },
      ],
    });
    expect(screen.getByText("Expired")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Copy invite link" }),
    ).toBeInTheDocument();
  });

  test("a website account is given a role on the account it has", async () => {
    const user = userEvent.setup();
    renderAccess({ account: websiteAccount });

    await user.click(
      screen.getByRole("button", { name: "Give portal access" }),
    );
    expect(screen.getByText(/No invite is\s+needed/)).toBeInTheDocument();
    await chooseRole(user, "Volunteer");
    await user.click(screen.getByRole("button", { name: "Give access" }));

    expect(assignRoleMock).toHaveBeenCalledWith("auth-1", "volunteer");
    expect(createGrantMock).not.toHaveBeenCalled();
  });

  test("an account with portal access keeps the Administration link only", () => {
    renderAccess({ account: staffAccount, hasPortalAccess: true });

    expect(
      screen.queryByRole("button", { name: "Give portal access" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Manage in Administration › Users" }),
    ).toBeInTheDocument();
  });

  test("renders no grant controls without administration:manage", () => {
    const { unmount } = renderAccess({ canManageAccounts: false });
    expect(
      screen.queryByRole("button", { name: "Give portal access" }),
    ).not.toBeInTheDocument();
    unmount();

    renderAccess({ canManageAccounts: false, pendingGrants: [grant] });
    expect(
      screen.queryByRole("list", { name: "Staged portal access" }),
    ).not.toBeInTheDocument();

    renderAccess({ canManageAccounts: false, account: websiteAccount });
    expect(
      screen.queryByRole("button", { name: "Give portal access" }),
    ).not.toBeInTheDocument();
  });
});
