"use client";

import { FormEvent, useEffect, useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import Link from "next/link";
import { Printer } from "lucide-react";
import {
  createDonationAction,
  getIntakeNumberedOnlyAction,
  listEventGiveawayTiersAction,
  type CreateDonationInput,
  type DonationGiveawayGrant,
  type GiveawayTierOption,
} from "./actions";
import type { ReceivedItemCode } from "./donation-core";
import { GiveawayTicketSummary } from "./giveaway-ticket-summary";
import { listEventOptionsAction } from "../events/actions";
import { listPeopleAction, type PersonListItem } from "../people/actions";
import { PersonPicker, type PickedPerson } from "../people/person-picker";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { InventoryCategory } from "@/lib/inventory";
import { todayInBrowser } from "@/lib/time";
import { formatCurrency } from "@/lib/format";
import { validateDonationItems } from "./donation-form";
import {
  createEmptyItem,
  DonationItemsEditor,
  firstErrorTarget,
  issuesToItemErrors,
  type ErrorFocusTarget,
  type ItemDraft,
  type ItemErrors,
} from "./donation-items-editor";
import { listInventoryCategoriesAction } from "../inventory/categories/actions";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";
import { RequiredFieldsNote } from "@/components/required-fields-note";
import {
  useControlledOpen,
  type ControlledOpenProps,
} from "@/components/portal/use-controlled-open";

// "saved" is the terminal step: every received item has a code to label it
// with (#1420), and, when the donation was recorded against an event whose
// giveaway has tiers configured, tickets to hand over (issue #5).
type Step = "donor" | "items" | "saved";

type SavedDonation = {
  codes: (ReceivedItemCode & { description: string })[];
  labelsHref: string | null;
};

// A named donor is picked from People, not retyped (#1592), and an anonymous
// donation has no donor at all -- so nothing here describes a person.
const initialDonorState = {
  isAnonymous: false,
  donor: null as PickedPerson | null,
  notes: "",
};

type DonorState = typeof initialDonorState;

export function AddDonationModal({
  triggerLabel = "Record donation",
  open: controlledOpen,
  onOpenChange,
  withTrigger = true,
  eventId,
  events,
  onSaved,
  initialAssetTag,
}: {
  triggerLabel?: string;
  eventId?: string;
  events?: { id: string; name: string }[];
  onSaved?: () => void;
  /** A blank label to receive a donation with (#1420): opens the sheet with
   *  it on the first item. The /portal/t resolver links here with one. */
  initialAssetTag?: string;
} & ControlledOpenProps) {
  const [open, setOpen] = useControlledOpen(
    controlledOpen,
    onOpenChange,
    Boolean(initialAssetTag),
  );
  const [step, setStep] = useState<Step>("donor");
  const [donor, setDonor] = useState<DonorState>(initialDonorState);
  const [items, setItems] = useState<ItemDraft[]>(() => [
    createEmptyItem(initialAssetTag),
  ]);
  const [itemErrors, setItemErrors] = useState<ItemErrors>({});
  const [errorFocus, setErrorFocus] = useState<ErrorFocusTarget | null>(null);
  const [saved, setSaved] = useState<SavedDonation | null>(null);
  const [sourceEventId, setSourceEventId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();
  const [giveawayTiers, setGiveawayTiers] = useState<GiveawayTierOption[]>([]);
  const [categories, setCategories] = useState<InventoryCategory[]>([]);
  const [grant, setGrant] = useState<DonationGiveawayGrant | null>(null);
  const [numberedOnly, setNumberedOnly] = useState(false);
  const [people, setPeople] = useState<PersonListItem[]>([]);
  // Callers on a page that already queried events pass them in; the sidebar
  // quick action has none, so load them on open instead of silently dropping
  // the event picker.
  const [loadedEvents, setLoadedEvents] = useState<
    { id: string; name: string }[]
  >([]);
  const eventOptions = events ?? loadedEvents;
  const showEventPicker = !eventId && !!eventOptions.length;
  const selectedEventId = eventId ?? sourceEventId;

  useEffect(() => {
    if (!open || eventId || events) return;
    listEventOptionsAction().then((result) => {
      if (!("error" in result)) setLoadedEvents(result.data);
    });
  }, [open, eventId, events]);

  // This modal is opened from client components (the sidebar quick actions and
  // the active-event card), so the vocabulary can't arrive as a server prop the
  // way it does on the items page -- same reason the two lookups above are
  // fetched here.
  useEffect(() => {
    if (!open) return;
    listInventoryCategoriesAction().then((result) => {
      if (!("error" in result)) setCategories(result.data);
    });
  }, [open]);

  // The donor picker's directory. A reader who cannot list People still sees
  // the picker, and can create the donor from it if they may create people.
  useEffect(() => {
    if (!open) return;
    listPeopleAction().then((result) => {
      if (!("error" in result)) setPeople(result.data);
    });
  }, [open]);

  // On numbered codes only (#1541) an item with nothing scanned is saved
  // without a code, and the sheet says so instead of promising one.
  useEffect(() => {
    if (!open) return;
    getIntakeNumberedOnlyAction().then((result) => {
      if (!("error" in result)) setNumberedOnly(result.data);
    });
  }, [open]);

  // An event with no giveaway, or a giveaway with no tiers, returns an empty
  // list and the per-item tier picker stays hidden.
  useEffect(() => {
    if (!open || !selectedEventId) return;
    let active = true;
    listEventGiveawayTiersAction(selectedEventId).then((result) => {
      if (!active) return;
      setGiveawayTiers("error" in result ? [] : result.data);
    });
    return () => {
      active = false;
    };
  }, [open, selectedEventId]);

  function updateDonor<K extends keyof DonorState>(
    key: K,
    value: DonorState[K],
  ) {
    setDonor((prev) => ({ ...prev, [key]: value }));
  }

  function handleOpenChange(nextOpen: boolean) {
    if (isPending) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      setStep("donor");
      setDonor(initialDonorState);
      setItems([createEmptyItem()]);
      setSourceEventId("");
      setError(null);
      setGiveawayTiers([]);
      setGrant(null);
      setSaved(null);
      setItemErrors({});
      setErrorFocus(null);
    }
  }

  function handleContinue() {
    if (!donor.isAnonymous && !donor.donor) {
      setError("Pick a donor, or mark the donation anonymous.");
      return;
    }
    setError(null);
    setStep("items");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const payload: CreateDonationInput = {
      isAnonymous: donor.isAnonymous,
      donorId: donor.isAnonymous ? undefined : donor.donor?.id,
      notes: donor.notes,
      items: items.map((item) => ({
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
      eventId: eventId ?? (sourceEventId || undefined),
      // The staffer's own day, not the server's. Gear arrives at an event,
      // after dark, which on a UTC server is already tomorrow (#1053).
      donatedOn: todayInBrowser(),
    };

    // Every problem at once, before the round trip (#1975). The server runs
    // the same checks again and the RPC stays the last word.
    const issues = validateDonationItems(payload.items);
    if (issues.length) {
      setItemErrors(issuesToItemErrors(issues, items));
      setErrorFocus(firstErrorTarget(issues, items));
      return;
    }

    startTransition(async () => {
      const result = await createDonationAction(payload);
      if ("error" in result) {
        // The server's parser names every item problem too; shown on the
        // rows like the form's own, rather than as one message at the end.
        const serverIssues = Object.entries(result.error.fields ?? {}).map(
          ([field, error]) => ({ field, error }),
        );
        const rowErrors = issuesToItemErrors(serverIssues, items);
        if (Object.keys(rowErrors).length) {
          setItemErrors(rowErrors);
          setErrorFocus(firstErrorTarget(serverIssues, items));
        } else {
          setError(result.error.message);
        }
        return;
      }
      refreshThen(() => {
        onSaved?.();

        // Codes and tickets are both things to act on at the table -- a label to
        // stick on each item, tickets to hand over -- so the sheet stays open on
        // them rather than closing behind a toast.
        const descriptions = new Map<string, string>();
        payload.items.forEach((item, index) => {
          const itemId = result.codes[index]?.itemId;
          if (itemId) descriptions.set(itemId, item.description.trim());
        });
        setSaved({
          codes: result.codes.map((code) => ({
            ...code,
            description: descriptions.get(code.itemId) ?? "",
          })),
          labelsHref: result.labelsHref ?? null,
        });
        setGrant(result.giveaway);
        setStep("saved");
        toast.success("Gear donation recorded.");
      });
    });
  }

  const faceValueTotal = items.reduce(
    (sum, item) => sum + (Number(item.faceValue) || 0),
    0,
  );

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      {withTrigger ? (
        <SheetTrigger
          render={
            <Button type="button" className="shrink-0 whitespace-nowrap" />
          }
        >
          {triggerLabel}
        </SheetTrigger>
      ) : null}
      {/* A right-hand sheet at a desk; `SheetContent` makes it the bottom
          drawer on a phone, as it does every sheet (#1561). */}
      {/* Wide for the items table (#1975); the donor step and the
          confirmation are a column of fields and keep the usual width. */}
      <SheetContent side="right" size={step === "items" ? "wide" : "lg"}>
        <SheetHeader>
          <SheetTitle>Record a donation</SheetTitle>
          <SheetDescription>
            {step === "donor"
              ? "Capture who the donation is from."
              : step === "items"
                ? "Add each item being added to inventory."
                : numberedOnly
                  ? grant
                    ? "The donation is saved. Hand over the tickets below."
                    : "The donation is saved."
                  : grant
                    ? "The donation is saved. Label each item and hand over the tickets below."
                    : "The donation is saved. Label each item with its code."}
          </SheetDescription>
        </SheetHeader>

        <div
          className="min-h-0 flex-1 overflow-y-auto px-4 pb-4"
          inert={isPending}
        >
          <p className="app-muted text-sm">
            {step === "donor"
              ? "Step 1 of 2 · Donor details"
              : step === "items"
                ? "Step 2 of 2 · Donated items"
                : "Donation recorded"}
          </p>

          {step === "saved" && saved && saved.codes.length > 0 && (
            <div className="mt-4 flex flex-col gap-3">
              <h3 className="text-sm font-medium">Item codes</h3>
              <ul className="flex flex-col gap-1 text-sm">
                {saved.codes.map((code) => (
                  <li key={code.itemId} className="flex gap-3">
                    <span className="font-mono font-semibold tracking-wider">
                      {code.code}
                    </span>
                    <span className="min-w-0 truncate">{code.description}</span>
                  </li>
                ))}
              </ul>
              {saved.labelsHref && (
                <Button
                  variant="secondary"
                  className="self-start"
                  nativeButton={false}
                  render={
                    <Link
                      href={saved.labelsHref}
                      onClick={() => handleOpenChange(false)}
                    />
                  }
                >
                  <Printer /> Print{" "}
                  {saved.codes.length === 1
                    ? "label"
                    : `${saved.codes.length} labels`}
                </Button>
              )}
            </div>
          )}

          {step === "saved" && grant && (
            <div className="mt-4">
              <GiveawayTicketSummary
                grant={grant}
                untieredCount={grant.untieredItemIds.length}
              />
            </div>
          )}

          <form
            id="add-donation-form"
            // The browser's own check stops at the first empty field; the
            // form's names every problem at once (#1975).
            noValidate
            onSubmit={handleSubmit}
            className="mt-4"
            hidden={step === "saved"}
          >
            {step === "donor" ? (
              <FieldGroup>
                <RequiredFieldsNote />
                <Field orientation="horizontal">
                  <Checkbox
                    id="isAnonymous"
                    checked={donor.isAnonymous}
                    onCheckedChange={(checked) => {
                      // Anonymous means no donor, so a picked one is dropped
                      // rather than kept out of sight and sent anyway.
                      updateDonor("isAnonymous", Boolean(checked));
                      if (checked) updateDonor("donor", null);
                    }}
                  />
                  <FieldLabel htmlFor="isAnonymous">Anonymous donor</FieldLabel>
                </Field>

                {!donor.isAnonymous && (
                  <Field>
                    <FieldLabel htmlFor="donor" required>
                      Donor
                    </FieldLabel>
                    <PersonPicker
                      id="donor"
                      required
                      people={people}
                      selected={donor.donor}
                      onSelect={(person) => updateDonor("donor", person)}
                      onPersonCreated={(person) =>
                        setPeople((prev) => [...prev, person])
                      }
                      newPersonRole="is_donor"
                      placeholder="Search donors by name or email..."
                    />
                  </Field>
                )}

                {showEventPicker && (
                  <Field>
                    <FieldLabel htmlFor="sourceEventId">
                      Source event
                    </FieldLabel>
                    <Select
                      value={sourceEventId || null}
                      onValueChange={(value) => {
                        setSourceEventId(value ?? "");
                        // Tiers belong to the previous event's giveaway; drop
                        // them so the picker can't offer stale options while
                        // the new event's tiers load.
                        setGiveawayTiers([]);
                      }}
                    >
                      <SelectTrigger id="sourceEventId" className="w-full">
                        <SelectValue placeholder="No event">
                          {(value: string) =>
                            eventOptions.find((event) => event.id === value)
                              ?.name ?? "No event"
                          }
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {eventOptions.map((event) => (
                          <SelectItem key={event.id} value={event.id}>
                            {event.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}

                <Field>
                  <FieldLabel htmlFor="donationNotes">Notes</FieldLabel>
                  <Textarea
                    id="donationNotes"
                    value={donor.notes}
                    onChange={(event) =>
                      updateDonor("notes", event.target.value)
                    }
                  />
                </Field>

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </FieldGroup>
            ) : (
              <FieldGroup>
                <RequiredFieldsNote />
                <DonationItemsEditor
                  items={items}
                  setItems={setItems}
                  errors={itemErrors}
                  setErrors={setItemErrors}
                  categories={categories}
                  giveawayTiers={giveawayTiers}
                  numberedOnly={numberedOnly}
                  focusTarget={errorFocus}
                />

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
              </FieldGroup>
            )}
          </form>
        </div>

        <SheetFooter>
          {step === "saved" ? (
            <Button type="button" onClick={() => handleOpenChange(false)}>
              Done
            </Button>
          ) : step === "donor" ? (
            <Button type="button" onClick={handleContinue}>
              Continue
            </Button>
          ) : (
            <>
              <p className="app-muted mr-auto min-w-0 self-center text-sm">
                {items.length === 1 ? "1 item" : `${items.length} items`}
                {faceValueTotal > 0
                  ? ` · ${formatCurrency(faceValueTotal)} face value`
                  : ""}
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setStep("donor")}
              >
                Back
              </Button>
              <Button
                type="submit"
                form="add-donation-form"
                disabled={isPending}
              >
                {isPending ? (
                  <>
                    <Spinner /> Saving...
                  </>
                ) : (
                  "Save donation"
                )}
              </Button>
            </>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
