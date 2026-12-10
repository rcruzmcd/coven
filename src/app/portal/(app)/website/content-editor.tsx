"use client";

import type { Json } from "@/lib/supabase/types";
import { FormEvent, MouseEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import Link from "next/link";
import { EyeOff, Info } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { runAction } from "@/components/portal/action-toast";
import {
  DiscardChangesDialog,
  useUnsavedChangesGuard,
} from "@/components/portal/unsaved-changes-guard";
import {
  imageSlotName,
  type ContentPage,
  type ContentSection,
} from "@/lib/site-content";
import type { DeviceClass } from "@/proxy";
import {
  isLegalSlotKey,
  type LegalPublishApproval,
} from "@/lib/legal-approval";
import type { EditorSlot, OutlineEntry } from "./content-shared";
import { draftValueFor, slotChanges } from "./content-diff";
import { ContentOutline } from "./content-outline";
import { ContentSectionCard } from "./content-section-card";
import { slotControlId, slotFieldId } from "./content-slot-field";
import { PublishChangesDialog } from "./publish-changes-dialog";
import {
  discardSiteContentDraftAction,
  publishSiteContentAction,
  saveSiteContentDraftAction,
} from "./actions";

export type { EditorSlot } from "./content-shared";

function initialValues(slots: EditorSlot[]): Record<string, Json> {
  return Object.fromEntries(slots.map(({ slot, value }) => [slot.key, value]));
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * The Site Content editor: one page of the public site at a time, with a rail
 * that can reach the other twelve.
 *
 * Saving and publishing are two gestures now (#793). Save stores a draft that
 * only this page can see; Publish moves it onto the public site, after showing
 * exactly which words change. Nothing else about the shell #792 built has
 * moved.
 */
export function ContentEditor({
  device,
  page,
  pages,
  sections,
  slots,
  outline,
  hiddenPages,
  programsFromModule,
  teamFromPeople,
  canEdit,
  approvalRequired,
}: {
  /** Which shape the rail takes, decided on the server (#1079, #1093). */
  device: DeviceClass;
  page: ContentPage;
  pages: readonly ContentPage[];
  sections: readonly ContentSection[];
  slots: EditorSlot[];
  /** Every slot on every page, so the rail can search across all of them. */
  outline: readonly OutlineEntry[];
  hiddenPages: readonly string[];
  /**
   * Whether this tenant's Programs page reads the Programs module rather than
   * the copy below (#898). Only `programs:items` is affected: the heading,
   * the introduction and the pillars are read in both modes.
   */
  programsFromModule: boolean;
  /**
   * Whether this tenant's Meet the Team page reads People rather than the
   * copy below (#1014). Only `about_team:team`'s member list is dead in that
   * mode; the heading, hero photo and missing-bio text are read either way.
   */
  teamFromPeople: boolean;
  canEdit: boolean;
  /**
   * Whether this organization requires a second approver before a legal
   * document publishes (#600). It changes nothing anywhere else on the site:
   * the publish dialog asks for an approval only when a `legal.*` slot is
   * among the changes going live.
   */
  approvalRequired: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, Json>>(() =>
    initialValues(slots),
  );
  const [error, setError] = useState<string | null>(null);
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  // The slots the publish dialog is open for: the whole page, or just one.
  const [publishing, setPublishing] = useState<string[] | null>(null);
  // Bumped whenever a value is replaced from outside the field that owns it,
  // so the keyed list and document editors reseed from the new value.
  const [resetToken, setResetToken] = useState(0);
  const { isPending, runWithToast, startTransition, refreshThen } =
    useActionWithRefresh();

  const initial = new Map(slots.map(({ slot, value }) => [slot.key, value]));

  // The page's photos as they stand on screen, keyed the short way a page
  // reads them. A `list` slot's `photo` field resolves a row's picture through
  // these, so pasting a link into a team member's photo slot updates that
  // member's preview before anything is saved (#922).
  const images: Record<string, string | null> = Object.fromEntries(
    slots
      .filter(({ slot }) => slot.type === "image")
      .map(({ slot }) => [
        imageSlotName(slot.key),
        typeof values[slot.key] === "string"
          ? (values[slot.key] as string)
          : null,
      ]),
  );
  const changed = slots
    .map(({ slot }) => slot.key)
    .filter((key) => !same(values[key], initial.get(key)));
  const dirtyKeys = new Set(changed);

  // Saved but not published: what a visitor to the site still is not seeing.
  const draftKeys = new Set(
    slots.filter((entry) => entry.hasDraft).map((entry) => entry.slot.key),
  );
  const unpublished = new Set([...draftKeys, ...changed]);

  // Switching page unmounts this form, so an unsaved edit used to disappear
  // with no prompt and no way back. A saved draft survives the navigation, so
  // only the unsaved edits are worth interrupting for (#791).
  const guard = useUnsavedChangesGuard(canEdit && changed.length > 0);

  function setValue(key: string, value: Json) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  function handlePageLink(
    event: MouseEvent<HTMLAnchorElement>,
    href: string,
  ): void {
    // A modified click opens a new tab and leaves this form alone, so only a
    // plain left click is worth interrupting.
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (guard.allowOpenChange(false)) return;
    event.preventDefault();
    setPendingHref(href);
  }

  function handleJump(slotKey: string) {
    document
      .getElementById(slotFieldId(slotKey))
      ?.scrollIntoView({ block: "start" });
    // A `list` or `document` slot has no single control to land on.
    document.getElementById(slotControlId(slotKey))?.focus();
  }

  /** The staged writes for the keys the editor has changed. */
  function draftWrites(keys: readonly string[]) {
    return keys.map((key) => {
      const slot = slots.find((entry) => entry.slot.key === key)!.slot;
      return { key, value: draftValueFor(slot, values[key]) };
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    runWithToast(() => saveSiteContentDraftAction(draftWrites(changed)), {
      success: `${page.label} draft saved. Publish it when you are ready.`,
      onError: setError,
    });
  }

  function handlePublish(
    keys: string[],
    approval: LegalPublishApproval | null,
  ) {
    setError(null);
    startTransition(async () => {
      // Publishing what is on screen, not what was last saved: an unsaved edit
      // is staged first so the diff the dialog showed is the diff that lands.
      const unsaved = keys.filter((key) => dirtyKeys.has(key));
      if (unsaved.length > 0) {
        const staged = await runAction(
          () => saveSiteContentDraftAction(draftWrites(unsaved)),
          { success: "Draft saved.", onError: setError },
        );
        if (!staged.ok) return;
      }
      await runAction(() => publishSiteContentAction(keys, approval), {
        success:
          keys.length === 1
            ? "Published."
            : `${keys.length} changes published.`,
        onError: setError,
        onSuccess: () => refreshThen(() => setPublishing(null)),
      });
    });
  }

  function handleDiscard() {
    setError(null);
    const staged = [...draftKeys];
    setValues(initialValues(slots));
    setResetToken((token) => token + 1);
    if (staged.length === 0) return;
    runWithToast(() => discardSiteContentDraftAction(staged), {
      success: "Unpublished changes discarded.",
      onError: setError,
    });
  }

  /** "Back to default" is local now: the revert is staged, then published. */
  function handleReset(slotKey: string) {
    const slot = slots.find((entry) => entry.slot.key === slotKey)?.slot;
    if (!slot) return;
    setError(null);
    setValue(slot.key, slot.default);
    setResetToken((token) => token + 1);
  }

  const publishKeys = publishing ?? [];
  const publishChanges = slotChanges(
    slots
      .filter((entry) => publishKeys.includes(entry.slot.key))
      .map((entry) => ({
        slot: entry.slot,
        value: values[entry.slot.key],
        published: entry.published,
      })),
  );

  // What the publish dialog has to ask for, if anything (#600). Only the
  // changes actually going live count: naming a legal slot that reads the same
  // as what is published publishes nothing, and asking for an approval of
  // nothing would stop the other twelve pages publishing beside it.
  const legalChanges = publishChanges.filter((change) =>
    isLegalSlotKey(change.slot.key),
  );
  const approvalNeeded = approvalRequired && legalChanges.length > 0;
  // Their own draft is the one they cannot publish -- whether it is saved
  // already or still on screen, since publishing stages what is on screen
  // first. Said here rather than left to the refusal the database returns, so
  // nobody writes an approval into a dialog that was never going to be
  // accepted.
  const draftedByViewer = legalChanges.some((change) => {
    const entry = slots.find((slot) => slot.slot.key === change.slot.key);
    return dirtyKeys.has(change.slot.key) || Boolean(entry?.draftedByViewer);
  });

  const hidden = hiddenPages.includes(page.key);

  return (
    <>
      <div className="grid gap-8 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]">
        <ContentOutline
          device={device}
          page={page}
          pages={pages}
          sections={sections}
          outline={outline}
          hiddenPages={hiddenPages}
          dirtyKeys={dirtyKeys}
          unpublishedKeys={unpublished}
          onJump={handleJump}
          onPageLink={handlePageLink}
        />

        <div className="min-w-0">
          {hidden && (
            <Alert className="mb-6">
              <EyeOff />
              <AlertDescription>
                {page.label} is hidden from the public site, so nothing written
                here is visible yet.{" "}
                <Link
                  href="/portal/website/page-visibility"
                  className="underline underline-offset-4"
                >
                  Change that in Page visibility
                </Link>
                .
              </AlertDescription>
            </Alert>
          )}

          {page.key === "legal" && (
            <Alert className="mb-6">
              <Info />
              <AlertDescription>
                Writing a document here does not put it in force. Which of the
                three this organization actually serves is set in{" "}
                <Link
                  href="/portal/website/legal-documents"
                  className="underline underline-offset-4"
                >
                  Legal documents
                </Link>
                .
              </AlertDescription>
            </Alert>
          )}

          {error && (
            <Alert variant="destructive" className="mb-6">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            {sections.map((section) => {
              const sectionSlots = slots.filter(
                ({ slot }) => slot.section === section.key,
              );
              if (sectionSlots.length === 0) return null;
              return (
                <ContentSectionCard
                  key={section.key}
                  page={page}
                  section={section}
                  notice={
                    programsFromModule && section.key === "programs:items" ? (
                      <ModuleSourceNotice
                        page="The Programs page"
                        what="the programs from the Programs module"
                        editHref="/portal/programs"
                        editLabel="Edit those in Programs"
                      />
                    ) : teamFromPeople && section.key === "about_team:team" ? (
                      <ModuleSourceNotice
                        page="The Meet the Team page"
                        what="the people added to it from their records in People"
                        editHref="/portal/people"
                        editLabel="Edit those in People"
                      />
                    ) : undefined
                  }
                  slots={sectionSlots}
                  values={values}
                  images={images}
                  initial={initial}
                  dirtyKeys={dirtyKeys}
                  canEdit={canEdit}
                  isPending={isPending}
                  resetToken={resetToken}
                  onChange={setValue}
                  onReset={handleReset}
                  onPublish={(key) => setPublishing([key])}
                />
              );
            })}

            {canEdit && (
              // Sticky, because the longest page is 2,500px of form and the
              // only control that commits used to sit above all of it (#792).
              <div className="rainbow-surface sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] p-4 shadow-md">
                <p className="app-muted text-sm" aria-live="polite">
                  {statusLine(changed.length, unpublished.size)}
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={isPending || unpublished.size === 0}
                    onClick={handleDiscard}
                  >
                    Discard
                  </Button>
                  <Button
                    type="submit"
                    variant="secondary"
                    disabled={isPending || changed.length === 0}
                  >
                    {isPending ? (
                      <>
                        <Spinner /> Saving...
                      </>
                    ) : (
                      "Save draft"
                    )}
                  </Button>
                  <Button
                    type="button"
                    disabled={isPending || unpublished.size === 0}
                    onClick={() => setPublishing([...unpublished])}
                  >
                    Publish
                  </Button>
                </div>
              </div>
            )}
          </form>
        </div>
      </div>

      <PublishChangesDialog
        // Keyed on what is being published, so each opening starts from an
        // empty approval rather than from whatever was typed the last time.
        key={publishKeys.join(",")}
        open={publishing !== null}
        onOpenChange={(open) => setPublishing(open ? publishing : null)}
        changes={publishChanges}
        pending={isPending}
        approvalNeeded={approvalNeeded}
        draftedByViewer={draftedByViewer}
        onConfirm={(approval) => handlePublish(publishKeys, approval)}
      />

      <DiscardChangesDialog
        guard={guard}
        subject={`the ${page.label} content`}
        onDiscard={() => {
          if (pendingHref) router.push(pendingHref);
          setPendingHref(null);
        }}
      />
    </>
  );
}

/**
 * Labels a list the public page is no longer reading, where it is edited.
 * Two pages can be pointed at a module instead of their copy -- Programs
 * (#898) and Meet the Team (#1014) -- and the notice is the same sentence
 * with the page and the module filled in.
 */
function ModuleSourceNotice({
  page,
  what,
  editHref,
  editLabel,
}: {
  page: string;
  what: string;
  editHref: string;
  editLabel: string;
}) {
  return (
    <Alert>
      <Info />
      <AlertDescription>
        {page} is set to list {what}, so this list is not what visitors see.{" "}
        <Link href={editHref} className="underline underline-offset-4">
          {editLabel}
        </Link>
        , or change where the page reads from in{" "}
        <Link
          href="/portal/website/page-layout"
          className="underline underline-offset-4"
        >
          Layout
        </Link>
        .
      </AlertDescription>
    </Alert>
  );
}

/**
 * The two states that now differ: edited but not saved, and saved but not
 * live. They are only worth separating when they disagree.
 */
function statusLine(unsaved: number, unpublished: number): string {
  if (unpublished === 0) return "Everything here is published.";
  const changes = `${unpublished} change${unpublished === 1 ? "" : "s"} not published yet.`;
  return unsaved > 0 && unsaved !== unpublished
    ? `${unsaved} unsaved, ${changes}`
    : changes;
}
