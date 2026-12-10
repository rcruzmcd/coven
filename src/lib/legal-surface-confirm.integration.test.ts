// Confirming a drifted legal document is still accurate (#1965), against a
// real stack.
//
// What mocks cannot answer: that `confirm_legal_surface` re-stamps the
// fingerprint without touching the text or the version history, that it keeps
// the original publish date, that it is gated on the publish permission, and
// that the second-approver gate asks for its record here too.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  adminClient,
  serviceRoleClient,
  unprivilegedActors,
} from "../../test/integration-setup";

const service = serviceRoleClient();

const SLOT = "legal.privacy";
const DOCUMENT = "privacy";
const FINGERPRINT = "legal_surface.privacy";

const TEXT = {
  title: "Privacy Policy",
  last_updated: "March 2026",
  summary: ["Summary."],
  sections: [{ id: "scope", title: "Scope", paragraphs: ["Ours."] }],
};

async function publishOwnText(surfaces: string[]) {
  const saved = await adminClient.rpc("save_site_content_drafts", {
    p_entries: [{ key: SLOT, value: TEXT }],
  });
  expect(saved.error).toBeNull();
  const published = await adminClient.rpc("publish_site_content", {
    p_keys: [SLOT],
    p_legal_surface: { surfaces },
  });
  expect(published.error).toBeNull();
}

async function fingerprint() {
  const { data } = await service
    .from("app_settings")
    .select("value")
    .eq("key", FINGERPRINT)
    .maybeSingle();
  return data?.value as Record<string, unknown> | undefined;
}

async function versionCount() {
  const { count } = await service
    .from("legal_document_versions")
    .select("version", { count: "exact", head: true })
    .eq("document", DOCUMENT);
  return count ?? 0;
}

async function setApprovalGate(on: boolean) {
  if (on) {
    const tenant = (
      await service.from("app_settings").select("tenant_id").limit(1).single()
    ).data?.tenant_id;
    await service.from("app_settings").upsert({
      tenant_id: tenant,
      key: "legal_approval.required",
      value: true,
    });
  } else {
    await service
      .from("app_settings")
      .delete()
      .eq("key", "legal_approval.required");
  }
}

async function clear() {
  await setApprovalGate(false);
  await service.from("app_settings").delete().eq("key", FINGERPRINT);
  await service
    .from("legal_document_versions")
    .delete()
    .eq("document", DOCUMENT);
  await service.from("site_content").delete().eq("key", SLOT);
}

beforeEach(clear);
afterEach(clear);

describe("confirm_legal_surface", () => {
  test("re-stamps the fingerprint without a new version, keeping the publish date", async () => {
    await publishOwnText(["contact"]);
    const before = await fingerprint();
    const versions = await versionCount();
    const { data: published } = await service
      .from("site_content")
      .select("value")
      .eq("key", SLOT)
      .single();

    const { error } = await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: ["contact", "artworkSubmissions"],
    });
    expect(error).toBeNull();

    const after = await fingerprint();
    expect(after?.surfaces).toEqual(["artworkSubmissions", "contact"]);
    expect(after?.published_at).toEqual(before?.published_at);
    expect(typeof after?.confirmed_at).toBe("string");
    expect(typeof after?.confirmed_by).toBe("string");
    expect(await versionCount()).toBe(versions);
    const { data: still } = await service
      .from("site_content")
      .select("value")
      .eq("key", SLOT)
      .single();
    expect(still?.value).toEqual(published?.value);
  });

  test("a later publish replaces the confirmation", async () => {
    await publishOwnText(["contact"]);
    await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: ["contact", "artworkSubmissions"],
    });
    await publishOwnText(["contact"]);
    const after = await fingerprint();
    expect(after?.confirmed_at).toBeUndefined();
    expect(after?.surfaces).toEqual(["contact"]);
  });

  test("refuses a document the tenant has no text of its own for", async () => {
    const { error } = await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: ["contact"],
    });
    expect(error?.message).toBe("NOT_OWN_TEXT");
    expect(await fingerprint()).toBeUndefined();
  });

  test("refuses a document that is not in force", async () => {
    const { error } = await adminClient.rpc("confirm_legal_surface", {
      p_document: "terms",
      p_surfaces: ["contact"],
    });
    // No terms text either; either refusal leaves nothing written.
    expect(["NOT_OWN_TEXT", "NOT_IN_FORCE"]).toContain(error?.message ?? "");
  });

  test("refuses a malformed document key or surface list", async () => {
    await publishOwnText(["contact"]);
    const badKey = await adminClient.rpc("confirm_legal_surface", {
      p_document: "privacy'; --",
      p_surfaces: ["contact"],
    });
    expect(badKey.error?.message).toBe("UNKNOWN_DOCUMENT");
    const badSurfaces = await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: { contact: true },
    });
    expect(badSurfaces.error?.message).toBe("INVALID_SURFACES");
  });

  test("with the approval gate on, requires and records the approval", async () => {
    await publishOwnText(["contact"]);
    await setApprovalGate(true);

    const bare = await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: ["contact", "artworkSubmissions"],
    });
    expect(bare.error?.message).toBe("APPROVAL_REQUIRED");

    const approved = await adminClient.rpc("confirm_legal_surface", {
      p_document: DOCUMENT,
      p_surfaces: ["contact", "artworkSubmissions"],
      p_approval: { reference: "Board meeting", notes: "Still right." },
    });
    expect(approved.error).toBeNull();
    const after = await fingerprint();
    expect(after?.approval_reference).toBe("Board meeting");
    expect(after?.review_notes).toBe("Still right.");
  });

  test("nobody without the publish permission can confirm", async () => {
    await publishOwnText(["contact"]);
    const before = await fingerprint();
    for (const { name, client } of await unprivilegedActors()) {
      const { error } = await client.rpc("confirm_legal_surface", {
        p_document: DOCUMENT,
        p_surfaces: ["contact", "artworkSubmissions"],
      });
      expect(error, name).not.toBeNull();
    }
    expect(await fingerprint()).toEqual(before);
  });
});
