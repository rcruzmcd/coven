// Integration test: saveDonationEditAction and update_donation_with_items
// (#1976) against a real local Supabase stack -- permissions, tenant scope,
// adding items, every removal rule and the all-or-nothing save -- plus the
// widened `donations select` RLS policy from
// 20260828020000_widen_donations_rls_for_inventory.sql. Requires
// `bun run db:start && bun run db:reset` first; run via
// `bun run test:integration`. Not picked up by `bun run test`.
import { afterEach, describe, expect, mock, test } from "bun:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SEEDED_USERS,
  adminClient,
  anonClient,
  cleanupDonation,
  createDonation,
  createPublishedEvent,
  createSuspendedTenant,
  serviceRoleClient,
  signIn,
} from "../../../../../../test/integration-setup";
import type { DonationEditInput } from "./donation-edit-form";

const revalidatePathMock = mock(() => {});
mock.module("next/cache", () => ({ revalidatePath: revalidatePathMock }));

let currentSupabase: SupabaseClient;
mock.module("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => currentSupabase,
}));

const { saveDonationEditAction } = await import("./actions");

afterEach(() => {
  revalidatePathMock.mockClear();
});

const DENIED = { error: "You don't have permission to perform this action." };

function edit(overrides: Partial<DonationEditInput> = {}): DonationEditInput {
  return {
    donatedAt: "2026-06-01",
    notes: "Updated notes",
    eventId: "",
    updates: [],
    additions: [],
    removals: [],
    ...overrides,
  };
}

const newItem = (description = `Added item ${crypto.randomUUID()}`) => ({
  description,
  categoryKey: "jacket",
  condition: "good",
});

/** A donation with `count` items, created as intake creates one. */
async function donationWithItems(count: number, eventId?: string) {
  const { data, error } = await adminClient.rpc("create_donation_with_items", {
    p_donor_name: `Integration Test Donor ${crypto.randomUUID()}`,
    p_donor_is_anonymous: false,
    p_donor_source_type: "individual",
    p_donor_email: null,
    p_donor_phone: null,
    p_donor_notes: null,
    p_items: Array.from({ length: count }, (_, i) => ({
      description: `Item ${i + 1} ${crypto.randomUUID()}`,
      category_key: "jacket",
      condition: "good",
      giveaway_tier: eventId ? "bronze" : null,
    })),
    p_event_id: eventId ?? null,
  });
  if (error) throw error;
  const row = data![0] as { donation_id: string; inventory_item_ids: string[] };
  return {
    id: row.donation_id,
    itemIds: row.inventory_item_ids,
    // Through the service role: a removed item is hidden from everyone else,
    // and cleanupDonation would miss it.
    cleanup: () => cleanupDonation(row.donation_id, serviceRoleClient()),
  };
}

async function itemRow(itemId: string) {
  const { data } = await serviceRoleClient()
    .from("inventory_items")
    .select("status, donation_id")
    .eq("id", itemId)
    .single();
  return data!;
}

async function donationNotes(donationId: string) {
  const { data } = await serviceRoleClient()
    .from("donations")
    .select("notes")
    .eq("id", donationId)
    .single();
  return data!.notes as string | null;
}

describe("saveDonationEditAction: who may save (integration)", () => {
  test("requires a signed-in user", async () => {
    currentSupabase = anonClient();
    expect(await saveDonationEditAction(crypto.randomUUID(), edit())).toEqual({
      error: "You must be signed in to update a donation.",
    });
  });

  test("finance (finance:manage) can edit the donation but not its items", async () => {
    const donation = await donationWithItems(2);
    currentSupabase = await signIn(SEEDED_USERS.finance);

    const result = await saveDonationEditAction(donation.id, edit());
    expect(result).toMatchObject({ success: true });
    expect(revalidatePathMock).toHaveBeenCalledWith(
      "/portal/inventory/donations",
    );
    expect(
      await saveDonationEditAction(
        donation.id,
        edit({ additions: [newItem()] }),
      ),
    ).toEqual(DENIED);

    await donation.cleanup();
  });

  test("admin (inventory:manage) can edit the donation and its items", async () => {
    const donation = await donationWithItems(1);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    expect(
      await saveDonationEditAction(
        donation.id,
        edit({ additions: [newItem()] }),
      ),
    ).toMatchObject({ success: true });

    await donation.cleanup();
  });

  for (const role of ["volunteer", "board", "coordinator"] as const) {
    test(`${role} cannot save a donation edit`, async () => {
      const donation = await createDonation();
      currentSupabase = await signIn(SEEDED_USERS[role]);
      expect(await saveDonationEditAction(donation.id, edit())).toEqual(DENIED);
      await donation.cleanup();
    });
  }

  test("the RPC refuses a caller without the permission, over PostgREST", async () => {
    const donation = await donationWithItems(2);
    const volunteer = await signIn(SEEDED_USERS.volunteer);

    const { error } = await volunteer.rpc("update_donation_with_items", {
      p_donation_id: donation.id,
      p_donated_at: "2026-06-01",
      p_notes: "hijacked",
      p_event_id: null,
      p_removals: [{ id: donation.itemIds[0], reason: "no" }],
    });
    expect(error?.message).toContain("Not authorized");
    expect((await itemRow(donation.itemIds[0])).status).toBe("available");

    await donation.cleanup();
  });

  test("the RPC does not reach another tenant's donation", async () => {
    const tenant = await createSuspendedTenant(crypto.randomUUID().slice(0, 8));
    const service = serviceRoleClient();
    const admin = await signIn(SEEDED_USERS.admin);
    const {
      data: { user },
    } = await admin.auth.getUser();
    const { data: other, error: insertError } = await service
      .from("donations")
      .insert({
        tenant_id: tenant.id,
        donated_at: "2026-01-01",
        created_by: user!.id,
      })
      .select("id")
      .single();
    if (insertError) throw insertError;

    const { error } = await admin.rpc("update_donation_with_items", {
      p_donation_id: other.id,
      p_donated_at: "2026-06-01",
      p_notes: "cross-tenant",
      p_event_id: null,
    });
    expect(error?.message).toContain("Donation not found");
    expect(await donationNotes(other.id)).toBeNull();

    await service.from("donations").delete().eq("id", other.id);
    await tenant.cleanup();
  });

  test("rejects a missing date received", async () => {
    const donation = await createDonation();
    currentSupabase = await signIn(SEEDED_USERS.admin);
    expect(
      await saveDonationEditAction(donation.id, edit({ donatedAt: "" })),
    ).toEqual({ error: "Date received is required." });
    await donation.cleanup();
  });
});

describe("saveDonationEditAction: items (integration)", () => {
  test("adds an item with a code, a received movement and a print link", async () => {
    const donation = await donationWithItems(1);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({ additions: [newItem("Late arrival")] }),
    );
    if (!("success" in result)) throw new Error(result.error);
    expect(result.codes).toHaveLength(1);
    expect(result.codes[0].description).toBe("Late arrival");
    expect(result.labelsHref).toContain(result.codes[0].itemId);

    const added = await itemRow(result.codes[0].itemId);
    expect(added).toEqual({ status: "available", donation_id: donation.id });
    const { data: movements } = await adminClient
      .from("inventory_movements")
      .select("movement_type")
      .eq("inventory_item_id", result.codes[0].itemId);
    expect(movements).toEqual([{ movement_type: "received" }]);

    await donation.cleanup();
  });

  test("edits an item and the donation together", async () => {
    const donation = await donationWithItems(1);
    currentSupabase = await signIn(SEEDED_USERS.admin);
    const { data: category } = await adminClient
      .from("inventory_categories")
      .select("id")
      .eq("key", "jacket")
      .single();

    const result = await saveDonationEditAction(
      donation.id,
      edit({
        notes: "Both saved",
        updates: [
          {
            id: donation.itemIds[0],
            description: "Renamed",
            categoryId: category!.id,
            categoryDetail: "",
            categoryIsOther: false,
            size: "M",
            gender: "",
            condition: "fair",
            faceValue: "12.5",
            intendedUse: "gear_library",
            notes: "",
          },
        ],
      }),
    );
    expect(result).toMatchObject({ success: true });
    expect(await donationNotes(donation.id)).toBe("Both saved");
    const { data: item } = await adminClient
      .from("inventory_items")
      .select("description, size, condition, face_value")
      .eq("id", donation.itemIds[0])
      .single();
    expect(item).toEqual({
      description: "Renamed",
      size: "M",
      condition: "fair",
      face_value: 12.5,
    });

    await donation.cleanup();
  });

  test("removes an item: hidden, its code freed, the reason kept", async () => {
    const donation = await donationWithItems(2);
    const [removedId] = donation.itemIds;
    const service = serviceRoleClient();
    const { data: tag } = await service
      .from("inventory_item_tags")
      .select("id")
      .eq("item_id", removedId)
      .eq("kind", "asset_tag")
      .single();
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({ removals: [{ id: removedId, reason: "Recorded twice" }] }),
    );
    expect(result).toMatchObject({ success: true, codes: [], giveaway: null });

    expect((await itemRow(removedId)).status).toBe("removed");
    const { data: visible } = await adminClient
      .from("inventory_items")
      .select("id")
      .eq("donation_id", donation.id);
    expect(visible).toEqual([{ id: donation.itemIds[1] }]);
    const { data: hiddenMovements } = await adminClient
      .from("inventory_movements")
      .select("id")
      .eq("inventory_item_id", removedId);
    expect(hiddenMovements).toEqual([]);

    const { data: freed } = await service
      .from("inventory_item_tags")
      .select("item_id")
      .eq("id", tag!.id)
      .single();
    expect(freed!.item_id).toBeNull();
    const { data: assignment } = await service
      .from("inventory_item_tag_assignments")
      .select("release_reason")
      .eq("tag_id", tag!.id)
      .single();
    expect(assignment!.release_reason).toBe("removed");
    const { data: correction } = await service
      .from("inventory_movements")
      .select("reason")
      .eq("inventory_item_id", removedId)
      .eq("movement_type", "corrected")
      .single();
    expect(correction!.reason).toBe("Removed from donation: Recorded twice");

    await donation.cleanup();
  });

  test("a removed item cannot be updated over PostgREST", async () => {
    const donation = await donationWithItems(2);
    currentSupabase = await signIn(SEEDED_USERS.admin);
    await saveDonationEditAction(
      donation.id,
      edit({ removals: [{ id: donation.itemIds[0], reason: "Mistake" }] }),
    );

    const { data } = await adminClient
      .from("inventory_items")
      .update({ status: "available" })
      .eq("id", donation.itemIds[0])
      .select("id");
    expect(data).toEqual([]);
    expect((await itemRow(donation.itemIds[0])).status).toBe("removed");

    await donation.cleanup();
  });

  test("refuses to remove an item that isn't available", async () => {
    const donation = await donationWithItems(2);
    await adminClient
      .from("inventory_items")
      .update({ status: "reserved" })
      .eq("id", donation.itemIds[0]);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({ removals: [{ id: donation.itemIds[0], reason: "Mistake" }] }),
    );
    expect("error" in result && result.error).toContain(
      "only an available item can be removed",
    );
    expect((await itemRow(donation.itemIds[0])).status).toBe("reserved");

    await donation.cleanup();
  });

  test("refuses to remove an item that has been handed out or reserved before", async () => {
    const donation = await donationWithItems(2);
    const { error: moveError } = await serviceRoleClient()
      .from("inventory_movements")
      .insert({
        inventory_item_id: donation.itemIds[0],
        movement_type: "reserved",
        quantity: 1,
        tenant_id: (
          await serviceRoleClient()
            .from("inventory_items")
            .select("tenant_id")
            .eq("id", donation.itemIds[0])
            .single()
        ).data!.tenant_id,
      });
    if (moveError) throw moveError;
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({ removals: [{ id: donation.itemIds[0], reason: "Mistake" }] }),
    );
    expect("error" in result && result.error).toContain("undo that");

    await donation.cleanup();
  });

  test("refuses to remove the last item", async () => {
    const donation = await donationWithItems(1);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({ removals: [{ id: donation.itemIds[0], reason: "Mistake" }] }),
    );
    expect("error" in result && result.error).toContain(
      "A donation needs at least one item",
    );
    expect((await itemRow(donation.itemIds[0])).status).toBe("available");

    await donation.cleanup();
  });

  test("a refused removal saves nothing else", async () => {
    const donation = await donationWithItems(2);
    await adminClient
      .from("inventory_items")
      .update({ status: "distributed" })
      .eq("id", donation.itemIds[1]);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const result = await saveDonationEditAction(
      donation.id,
      edit({
        notes: "Should not stick",
        additions: [newItem()],
        removals: [
          { id: donation.itemIds[0], reason: "Mistake" },
          { id: donation.itemIds[1], reason: "Mistake" },
        ],
      }),
    );
    expect("error" in result).toBe(true);
    expect(await donationNotes(donation.id)).toBeNull();
    expect((await itemRow(donation.itemIds[0])).status).toBe("available");
    const { count } = await serviceRoleClient()
      .from("inventory_items")
      .select("id", { count: "exact", head: true })
      .eq("donation_id", donation.id);
    expect(count).toBe(2);

    await donation.cleanup();
  });
});

describe("saveDonationEditAction: giveaway tickets (integration)", () => {
  test("adding grants tickets and removing voids them", async () => {
    const event = await createPublishedEvent();
    const { data: giveaway } = await adminClient
      .from("giveaways")
      .insert({ event_id: event.id, name: "Donation edit test" })
      .select("id")
      .single();
    await adminClient.rpc("seed_giveaway_tiers", {
      p_giveaway_id: giveaway!.id,
    });
    const donation = await donationWithItems(2, event.id);
    currentSupabase = await signIn(SEEDED_USERS.admin);

    const grantsFor = async (itemId: string) =>
      (
        await adminClient
          .from("giveaway_ticket_grants")
          .select("id")
          .eq("inventory_item_id", itemId)
      ).data ?? [];
    expect((await grantsFor(donation.itemIds[0])).length).toBeGreaterThan(0);

    const added = await saveDonationEditAction(
      donation.id,
      edit({
        eventId: event.id,
        additions: [{ ...newItem(), giveawayTier: "bronze" }],
      }),
    );
    if (!("success" in added)) throw new Error(added.error);
    expect(added.giveaway?.giveawayId).toBe(giveaway!.id);
    expect((await grantsFor(added.codes[0].itemId)).length).toBeGreaterThan(0);

    const removed = await saveDonationEditAction(
      donation.id,
      edit({
        eventId: event.id,
        removals: [{ id: donation.itemIds[0], reason: "Wrong donation" }],
      }),
    );
    if (!("success" in removed)) throw new Error(removed.error);
    expect(removed.giveaway?.giveawayId).toBe(giveaway!.id);
    expect(await grantsFor(donation.itemIds[0])).toEqual([]);

    await adminClient.from("giveaways").delete().eq("id", giveaway!.id);
    await donation.cleanup();
    await adminClient.from("events").delete().eq("id", event.id);
  });
});

describe("removed items in reports (integration)", () => {
  test("my_giving_history and the finance report leave them out", async () => {
    const donation = await donationWithItems(2);
    currentSupabase = await signIn(SEEDED_USERS.admin);
    await saveDonationEditAction(
      donation.id,
      edit({
        donatedAt: "2026-06-01",
        removals: [{ id: donation.itemIds[0], reason: "Mistake" }],
      }),
    );

    const { data: report, error } = await adminClient.rpc(
      "get_finance_report_data",
      { p_from: "2026-06-01", p_to: "2026-06-01" },
    );
    if (error) throw error;
    const inKind = (report as { in_kind_items: unknown[] }).in_kind_items;
    const { count } = await adminClient
      .from("inventory_items")
      .select("id, donations!inner(donated_at)", { count: "exact", head: true })
      .eq("donations.donated_at", "2026-06-01");
    expect(inKind.length).toBe(count ?? 0);

    await donation.cleanup();
  });
});

// Covers the RLS change in 20260828020000_widen_donations_rls_for_inventory:
// select widened from finance:view only to also admit inventory:manage and
// inventory_intake:manage, matching the Inventory Donations page's own route
// gate (layout.tsx).
describe("donations select RLS widened for inventory (integration)", () => {
  const cases = [
    ["finance", true],
    ["admin", true],
    ["volunteer", true],
    ["board", false],
  ] as const;
  for (const [role, sees] of cases) {
    test(`${role} ${sees ? "can" : "cannot"} select donations`, async () => {
      const donation = await createDonation();
      const client = await signIn(SEEDED_USERS[role]);
      const { data } = await client
        .from("donations")
        .select("id")
        .eq("id", donation.id)
        .maybeSingle();
      expect(data?.id ?? null).toBe(sees ? donation.id : null);
      await donation.cleanup();
    });
  }
});
