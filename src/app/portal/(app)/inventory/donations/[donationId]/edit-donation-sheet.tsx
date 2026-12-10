"use client";

import { FormEvent, useEffect, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { ArrowLeft, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { saveDonationEditAction } from "../actions";
import type { DonationEditInput } from "../donation-edit-form";
import { listInventoryCategoriesAction } from "../../categories/actions";
import {
  getIntakeNumberedOnlyAction,
  listEventGiveawayTiersAction,
  type DonationGiveawayGrant,
  type GiveawayTierOption,
} from "../../../home/actions";
import { validateDonationItems } from "../../../home/donation-form";
import {
  DonationItemsEditor,
  createEmptyItem,
  firstErrorTarget,
  issuesToItemErrors,
  type ErrorFocusTarget,
  type ItemDraft,
  type ItemErrors,
} from "../../../home/donation-items-editor";
import {
  ItemCodesPanel,
  type DescribedItemCode,
} from "../../../home/item-codes-panel";
import { GiveawayTicketSummary } from "../../../home/giveaway-ticket-summary";
import { CategorySelect } from "@/components/portal/category-select";
import { OTHER_CATEGORY_KEY, type InventoryCategory } from "@/lib/inventory";
import {
  CONDITIONS,
  GENDERS,
  INTENDED_USES,
  donorLabel,
  labelFor,
  type DonationItemRow,
  type DonationRow,
  type EventOption,
} from "../donation-shared";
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
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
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
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { MarkdownTextarea } from "@/components/portal/markdown-textarea";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";

function donationFormStateFor(donation: DonationRow) {
  return {
    // Already "YYYY-MM-DD": a `date` column, straight into the date input.
    donatedAt: donation.donated_at,
    notes: donation.notes ?? "",
    eventId: donation.event_id ?? "",
  };
}

type DonationFormState = ReturnType<typeof donationFormStateFor>;

function itemFormStateFor(item: DonationItemRow) {
  return {
    description: item.description,
    categoryId: item.category_id ?? "",
    categoryDetail: item.type ?? "",
    size: item.size ?? "",
    gender: item.gender ?? "",
    condition: item.condition,
    intendedUse: item.intended_use,
    faceValue: item.face_value === null ? "" : String(item.face_value),
    notes: item.notes ?? "",
  };
}

type ItemFormState = ReturnType<typeof itemFormStateFor>;

function itemsFormStateFor(donation: DonationRow) {
  return Object.fromEntries(
    donation.inventory_items.map((item) => [item.id, itemFormStateFor(item)]),
  );
}

function isDonationDirty(form: DonationFormState, donation: DonationRow) {
  const baseline = donationFormStateFor(donation);
  return (Object.keys(baseline) as (keyof DonationFormState)[]).some(
    (key) => form[key] !== baseline[key],
  );
}

function isItemDirty(form: ItemFormState, item: DonationItemRow) {
  const baseline = itemFormStateFor(item);
  return (Object.keys(baseline) as (keyof ItemFormState)[]).some(
    (key) => form[key] !== baseline[key],
  );
}

/**
 * Editing stays on a Sheet for this pass (#469) — the dedicated detail page
 * shows the read-only view that used to live in the old DonationSheet's view
 * mode, and this sheet carries over its edit mode unchanged.
 */
export function EditDonationSheet({
  donation,
  events,
}: {
  donation: DonationRow;
  /** Events the donation can be linked to, newest first. */
  events: EventOption[];
}) {
  const [open, setOpen] = useState(false);
  const [donationForm, setDonationForm] = useState(() =>
    donationFormStateFor(donation),
  );
  const [itemsForm, setItemsForm] = useState<Record<string, ItemFormState>>(
    () => itemsFormStateFor(donation),
  );
  // Items marked for removal, with why (#1976). Nothing is removed until save.
  const [removals, setRemovals] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<DonationItemRow | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  // Items to add, in intake's own table (#1975). Empty: not adding.
  const [additions, setAdditions] = useState<ItemDraft[]>([]);
  const [additionErrors, setAdditionErrors] = useState<ItemErrors>({});
  const [errorFocus, setErrorFocus] = useState<ErrorFocusTarget | null>(null);
  const [numberedOnly, setNumberedOnly] = useState(false);
  const [giveawayTiers, setGiveawayTiers] = useState<GiveawayTierOption[]>([]);
  // Set after a save that gave added items codes or changed the tickets:
  // both are things to act on, so the sheet stays open on them.
  const [saved, setSaved] = useState<{
    codes: DescribedItemCode[];
    labelsHref: string | null;
    giveaway: DonationGiveawayGrant | null;
  } | null>(null);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);

  // Loaded on open rather than passed down: this sheet is rendered from a
  // client component, so there is no server parent to hand it the vocabulary.
  useEffect(() => {
    if (!open) return;
    listInventoryCategoriesAction().then((result) => {
      if (!("error" in result)) setCategories(result.data);
    });
  }, [open]);

  const adding = additions.length > 0;

  // What intake would show for a new item: whether it gets a generated code,
  // and the tier picker of the event's giveaway.
  useEffect(() => {
    if (!adding) return;
    getIntakeNumberedOnlyAction().then((result) => {
      if (!("error" in result)) setNumberedOnly(result.data);
    });
  }, [adding]);
  useEffect(() => {
    if (!adding || !donationForm.eventId) return;
    let active = true;
    listEventGiveawayTiersAction(donationForm.eventId).then((result) => {
      if (active) setGiveawayTiers("error" in result ? [] : result.data);
    });
    return () => {
      active = false;
    };
  }, [adding, donationForm.eventId]);

  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const formId = `edit-donation-form-${donation.id}`;
  // The events query is capped, so an older linked event may be missing from
  // it; keep it selectable so opening the sheet never silently drops it.
  const eventOptions =
    donation.event && !events.some((event) => event.id === donation.event!.id)
      ? [...events, donation.event]
      : events;

  const keptCount =
    donation.inventory_items.filter((item) => !(item.id in removals)).length +
    additions.length;

  const dirty =
    isDonationDirty(donationForm, donation) ||
    adding ||
    Object.keys(removals).length > 0 ||
    donation.inventory_items.some((item) =>
      isItemDirty(itemsForm[item.id], item),
    );

  function updateDonationField<K extends keyof DonationFormState>(
    key: K,
    value: DonationFormState[K],
  ) {
    setDonationForm((prev) => ({ ...prev, [key]: value }));
  }

  function updateItemField<K extends keyof ItemFormState>(
    itemId: string,
    key: K,
    value: ItemFormState[K],
  ) {
    setItemsForm((prev) => ({
      ...prev,
      [itemId]: { ...prev[itemId], [key]: value },
    }));
  }

  function reset() {
    setDonationForm(donationFormStateFor(donation));
    setItemsForm(itemsFormStateFor(donation));
    setRemovals({});
    setAdditions([]);
    setAdditionErrors({});
    setErrorFocus(null);
    setGiveawayTiers([]);
    setSaved(null);
    setError(null);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (isPending) return;
    if (!nextOpen && dirty && !saved) {
      setConfirmingDiscard(true);
      return;
    }
    setOpen(nextOpen);
    // Re-seed from the donation on every open: a save + router.refresh() may
    // have replaced the `donation` prop since this component mounted.
    if (nextOpen) reset();
    else setSaved(null);
  }

  function confirmDiscard() {
    reset();
    setConfirmingDiscard(false);
    setOpen(false);
  }

  function confirmRemove() {
    if (!removing || !removeReason.trim()) return;
    setRemovals((prev) => ({ ...prev, [removing.id]: removeReason.trim() }));
    setRemoving(null);
    setRemoveReason("");
  }

  function undoRemove(itemId: string) {
    setRemovals((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const input: DonationEditInput = {
      donatedAt: donationForm.donatedAt,
      notes: donationForm.notes,
      eventId: donationForm.eventId,
      updates: donation.inventory_items
        .filter(
          (item) =>
            !(item.id in removals) && isItemDirty(itemsForm[item.id], item),
        )
        .map((item) => {
          const form = itemsForm[item.id];
          return {
            id: item.id,
            ...form,
            categoryIsOther:
              categories.find((category) => category.id === form.categoryId)
                ?.key === OTHER_CATEGORY_KEY,
          };
        }),
      additions: additions.map((item) => ({
        description: item.description,
        size: item.size || undefined,
        categoryKey:
          categories.find((category) => category.id === item.categoryId)?.key ??
          "",
        categoryDetail: item.categoryDetail || undefined,
        gender: item.gender || undefined,
        condition: item.condition,
        faceValue: item.faceValue ? Number(item.faceValue) : null,
        notes: item.notes || undefined,
        intendedUse: item.intendedUse,
        giveawayTier: item.giveawayTier || undefined,
        photoUrl: item.photoUrl || undefined,
        assetTag: item.assetTag || undefined,
        barcode: item.barcode || undefined,
      })),
      removals: Object.entries(removals).map(([id, reason]) => ({
        id,
        reason,
      })),
    };

    // Every problem with the new rows at once, as intake does (#1975).
    const issues = validateDonationItems(input.additions);
    if (issues.length) {
      setAdditionErrors(issuesToItemErrors(issues, additions));
      setErrorFocus(firstErrorTarget(issues, additions));
      return;
    }

    run(
      async () => {
        const result = await saveDonationEditAction(donation.id, input);
        if ("error" in result && result.fields) {
          const serverIssues = Object.entries(result.fields).map(
            ([field, message]) => ({ field, error: message }),
          );
          setAdditionErrors(issuesToItemErrors(serverIssues, additions));
          setErrorFocus(firstErrorTarget(serverIssues, additions));
        }
        return result;
      },
      {
        onError: setError,
        onSuccess: (result) => {
          toast.success("Donation saved.");
          if (result.codes.length > 0 || result.giveaway) {
            setSaved(result);
            setRemovals({});
            setAdditions([]);
            return;
          }
          setOpen(false);
        },
      },
    );
  }

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetTrigger render={<Button type="button" variant="secondary" />}>
          <Pencil /> Edit
        </SheetTrigger>
        <SheetContent
          side="right"
          showCloseButton={false}
          size={adding ? "wide" : "lg"}
        >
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
              <SheetTitle>Edit donation</SheetTitle>
              <SheetDescription>
                {saved
                  ? "The donation is saved."
                  : "Update the details for this donation, and add or remove its items."}
              </SheetDescription>
            </div>
          </SheetHeader>

          {saved && (
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 pb-4">
              <ItemCodesPanel
                codes={saved.codes}
                labelsHref={saved.labelsHref}
                onNavigate={() => setOpen(false)}
              />
              {saved.giveaway && (
                <GiveawayTicketSummary
                  grant={saved.giveaway}
                  untieredCount={saved.giveaway.untieredItemIds.length}
                />
              )}
            </div>
          )}

          <form
            id={formId}
            // The browser's own check stops at the first empty field; the new
            // items' table names every problem at once (#1975).
            noValidate={adding}
            onSubmit={handleSubmit}
            className="flex min-h-0 flex-1 flex-col"
            hidden={saved !== null}
          >
            <div
              className="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
              inert={isPending}
            >
              <FieldGroup>
                <RequiredFieldsNote />
                <ReadOnlyField label="Donor" htmlFor="donation-donor-edit">
                  {donorLabel(donation)}
                </ReadOnlyField>
                <Field>
                  <FieldLabel htmlFor="donation-donatedAt" required>
                    Date received
                  </FieldLabel>
                  <Input
                    id="donation-donatedAt"
                    type="date"
                    required
                    value={donationForm.donatedAt}
                    onChange={(event) =>
                      updateDonationField("donatedAt", event.target.value)
                    }
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="donation-event-edit">
                    Source event
                  </FieldLabel>
                  <Select
                    value={donationForm.eventId || "none"}
                    onValueChange={(value) =>
                      updateDonationField(
                        "eventId",
                        value === "none" ? "" : (value ?? ""),
                      )
                    }
                  >
                    <SelectTrigger id="donation-event-edit" className="w-full">
                      <SelectValue placeholder="No event">
                        {(value: string) =>
                          value && value !== "none"
                            ? (eventOptions.find((event) => event.id === value)
                                ?.name ?? "No event")
                            : "No event"
                        }
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No event</SelectItem>
                      {eventOptions.map((event) => (
                        <SelectItem key={event.id} value={event.id}>
                          {event.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field>
                  <FieldLabel htmlFor="donation-notes-edit">
                    Donation notes
                  </FieldLabel>
                  <MarkdownTextarea
                    id="donation-notes-edit"
                    value={donationForm.notes}
                    onChange={(event) =>
                      updateDonationField("notes", event.target.value)
                    }
                  />
                </Field>

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </FieldGroup>

              <div className="mt-4 flex flex-col gap-4">
                {donation.inventory_items.map((item, index) => {
                  const form = itemsForm[item.id];
                  // An item that arrived with a refresh after this sheet
                  // was seeded; it is shown once the sheet is reopened.
                  if (!form) return null;
                  const removalReason = removals[item.id];
                  if (removalReason !== undefined) {
                    return (
                      <div
                        key={item.id}
                        className="flex items-start justify-between gap-3 rounded-md border border-dashed border-[var(--line)] p-4"
                      >
                        <div className="min-w-0 text-sm">
                          <p className="font-medium">
                            Item {index + 1} will be removed: {item.description}
                          </p>
                          <p className="app-muted mt-1">
                            Reason: {removalReason}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => undoRemove(item.id)}
                        >
                          <Undo2 /> Keep item
                        </Button>
                      </div>
                    );
                  }
                  const removable = item.status === "available";
                  return (
                    <FieldGroup
                      key={item.id}
                      className="rounded-md border border-[var(--line)] p-4"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <FieldLabel className="text-sm font-medium">
                          Item {index + 1}
                        </FieldLabel>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={!removable || keptCount <= 1}
                          aria-describedby={
                            !removable || keptCount <= 1
                              ? `edit-item-remove-note-${item.id}`
                              : undefined
                          }
                          onClick={() => {
                            setRemoveReason("");
                            setRemoving(item);
                          }}
                        >
                          <Trash2 /> Remove
                        </Button>
                      </div>
                      {(!removable || keptCount <= 1) && (
                        <FieldDescription
                          id={`edit-item-remove-note-${item.id}`}
                        >
                          {!removable
                            ? "Only an available item can be removed. Undo its distribution, reservation or status change first."
                            : "A donation needs at least one item. Add the right item before removing this one."}
                        </FieldDescription>
                      )}
                      <Field>
                        <FieldLabel
                          htmlFor={`edit-item-description-${item.id}`}
                          required
                        >
                          Item description
                        </FieldLabel>
                        <Textarea
                          id={`edit-item-description-${item.id}`}
                          required
                          value={form.description}
                          onChange={(event) =>
                            updateItemField(
                              item.id,
                              "description",
                              event.target.value,
                            )
                          }
                        />
                      </Field>
                      <Field orientation="responsive">
                        <CategorySelect
                          categories={categories}
                          categoryId={form.categoryId}
                          detail={form.categoryDetail}
                          idPrefix={`edit-item-${item.id}`}
                          onCategoryChange={(value) =>
                            updateItemField(item.id, "categoryId", value)
                          }
                          onDetailChange={(value) =>
                            updateItemField(item.id, "categoryDetail", value)
                          }
                        />
                        <Field>
                          <FieldLabel htmlFor={`edit-item-size-${item.id}`}>
                            Size
                          </FieldLabel>
                          <Input
                            id={`edit-item-size-${item.id}`}
                            value={form.size}
                            onChange={(event) =>
                              updateItemField(
                                item.id,
                                "size",
                                event.target.value,
                              )
                            }
                          />
                        </Field>
                      </Field>
                      <Field orientation="responsive">
                        <Field>
                          <FieldLabel htmlFor={`edit-item-gender-${item.id}`}>
                            Gender
                          </FieldLabel>
                          <Select
                            value={form.gender || null}
                            onValueChange={(value) =>
                              updateItemField(item.id, "gender", value ?? "")
                            }
                          >
                            <SelectTrigger
                              id={`edit-item-gender-${item.id}`}
                              className="w-full"
                            >
                              <SelectValue placeholder="Select a gender">
                                {(value: string) =>
                                  labelFor(GENDERS, value) ?? "Select a gender"
                                }
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {GENDERS.map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field>
                          <FieldLabel
                            htmlFor={`edit-item-condition-${item.id}`}
                          >
                            Condition
                          </FieldLabel>
                          <Select
                            value={form.condition || null}
                            onValueChange={(value) =>
                              updateItemField(item.id, "condition", value ?? "")
                            }
                          >
                            <SelectTrigger
                              id={`edit-item-condition-${item.id}`}
                              className="w-full"
                            >
                              <SelectValue placeholder="Select a condition">
                                {(value: string) =>
                                  labelFor(CONDITIONS, value) ??
                                  "Select a condition"
                                }
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              {CONDITIONS.map((option) => (
                                <SelectItem
                                  key={option.value}
                                  value={option.value}
                                >
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`edit-item-faceValue-${item.id}`}>
                          Face value ($)
                        </FieldLabel>
                        <Input
                          id={`edit-item-faceValue-${item.id}`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={form.faceValue}
                          onChange={(event) =>
                            updateItemField(
                              item.id,
                              "faceValue",
                              event.target.value,
                            )
                          }
                        />
                      </Field>
                      <Field>
                        <FieldLabel
                          htmlFor={`edit-item-intendedUse-${item.id}`}
                        >
                          Intended use
                        </FieldLabel>
                        <Select
                          value={form.intendedUse || null}
                          onValueChange={(value) =>
                            updateItemField(item.id, "intendedUse", value ?? "")
                          }
                        >
                          <SelectTrigger
                            id={`edit-item-intendedUse-${item.id}`}
                            className="w-full"
                          >
                            <SelectValue placeholder="Select an intended use">
                              {(value: string) =>
                                labelFor(INTENDED_USES, value) ??
                                "Select an intended use"
                              }
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {INTENDED_USES.map((option) => (
                              <SelectItem
                                key={option.value}
                                value={option.value}
                              >
                                {option.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FieldDescription>
                          Only gear library items appear on the public gear
                          library and can be requested or distributed to riders.
                        </FieldDescription>
                      </Field>
                      <Field>
                        <FieldLabel htmlFor={`edit-item-notes-${item.id}`}>
                          Item notes
                        </FieldLabel>
                        <MarkdownTextarea
                          id={`edit-item-notes-${item.id}`}
                          value={form.notes}
                          onChange={(event) =>
                            updateItemField(
                              item.id,
                              "notes",
                              event.target.value,
                            )
                          }
                        />
                      </Field>
                    </FieldGroup>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-col gap-3">
                {adding ? (
                  <>
                    <div className="flex items-center justify-between gap-3">
                      <h3 className="text-sm font-medium">New items</h3>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setAdditions([]);
                          setAdditionErrors({});
                        }}
                      >
                        Don&apos;t add items
                      </Button>
                    </div>
                    <DonationItemsEditor
                      items={additions}
                      setItems={setAdditions}
                      errors={additionErrors}
                      setErrors={setAdditionErrors}
                      categories={categories}
                      giveawayTiers={donationForm.eventId ? giveawayTiers : []}
                      numberedOnly={numberedOnly}
                      focusTarget={errorFocus}
                    />
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="secondary"
                    className="self-start"
                    onClick={() => setAdditions([createEmptyItem()])}
                  >
                    <Plus /> Add items
                  </Button>
                )}
              </div>
            </div>
          </form>

          <SheetFooter>
            {saved ? (
              <Button type="button" onClick={() => handleOpenChange(false)}>
                Done
              </Button>
            ) : (
              <Button type="submit" form={formId} disabled={isPending}>
                {isPending ? (
                  <>
                    <Spinner /> Saving...
                  </>
                ) : (
                  "Save changes"
                )}
              </Button>
            )}
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Remove “{removing?.description}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It leaves this donation and inventory when you save. Its label
              code is freed for another item, and any giveaway tickets it earned
              are voided.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field>
            <FieldLabel htmlFor="remove-item-reason" required>
              Reason
            </FieldLabel>
            <Textarea
              id="remove-item-reason"
              value={removeReason}
              placeholder="Recorded twice, wrong donation…"
              onChange={(event) => setRemoveReason(event.target.value)}
            />
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setRemoving(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={!removeReason.trim()}
              onClick={confirmRemove}
            >
              Remove item
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirmingDiscard}
        onOpenChange={(next) => !next && setConfirmingDiscard(false)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard changes?</AlertDialogTitle>
            <AlertDialogDescription>
              You have unsaved changes to this donation. Leaving now will
              discard them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setConfirmingDiscard(false)}>
              Keep editing
            </AlertDialogCancel>
            <AlertDialogAction onClick={confirmDiscard}>
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
