"use client";

import {
  type Dispatch,
  type KeyboardEvent,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import {
  ChevronDown,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  Copy,
  ScanLine,
  Trash2,
} from "lucide-react";
import type { GiveawayTierOption } from "./actions";
import { classifyIntakeScanAction } from "./intake-scan-actions";
import { TagScanner } from "@/components/portal/tag-scanner";
import { CategorySelect } from "@/components/portal/category-select";
import { PhotoUploadField } from "@/components/portal/photo-upload-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { FieldIssue } from "@/lib/forms";
import {
  INTENDED_USES,
  OTHER_CATEGORY_KEY,
  type InventoryCategory,
} from "@/lib/inventory";
import { cn } from "@/lib/utils";

const GENDERS = [
  { value: "unisex", label: "Unisex" },
  { value: "men", label: "Men" },
  { value: "women", label: "Women" },
  { value: "kids", label: "Kids" },
  { value: "other", label: "Other" },
];

const CONDITIONS = [
  { value: "new", label: "New" },
  { value: "like_new", label: "Like new" },
  { value: "good", label: "Good" },
  { value: "fair", label: "Fair" },
  { value: "poor", label: "Poor" },
];

export type ItemDraft = {
  key: string;
  description: string;
  size: string;
  categoryId: string;
  categoryDetail: string;
  gender: string;
  condition: string;
  faceValue: string;
  notes: string;
  intendedUse: string;
  giveawayTier: string;
  photoUrl: string;
  /** A pre-printed blank label scanned for this item (#1420). */
  assetTag: string;
  /** A manufacturer barcode scanned off it. */
  barcode: string;
};

export function createEmptyItem(assetTag = ""): ItemDraft {
  return {
    key: crypto.randomUUID(),
    description: "",
    size: "",
    categoryId: "",
    categoryDetail: "",
    gender: "",
    condition: "",
    faceValue: "",
    notes: "",
    intendedUse: "gear_library",
    giveawayTier: "",
    photoUrl: "",
    assetTag,
    barcode: "",
  };
}

/**
 * Item errors, keyed `${item.key}:${field}` where `field` is the parser's name
 * for it (a `DonationItemInput` key). Keyed on the draft rather than its index
 * so removing a row cannot move a message onto its neighbour.
 */
export type ItemErrors = Record<string, string>;

export type ErrorFocusTarget = { itemKey: string; field: string };

/** Where focus goes for a failed save: the first issue's control. */
export function firstErrorTarget(
  issues: FieldIssue[],
  items: ItemDraft[],
): ErrorFocusTarget | null {
  for (const issue of issues) {
    const match = /^items\.(\d+)\.(\w+)$/.exec(issue.field);
    const item = match ? items[Number(match[1])] : undefined;
    if (match && item) return { itemKey: item.key, field: match[2] };
  }
  return null;
}

const errorKey = (itemKey: string, field: string) => `${itemKey}:${field}`;

/** The order a row's problems are listed and focused in: its reading order. */
const FIELD_ORDER = [
  "description",
  "categoryKey",
  "categoryDetail",
  "condition",
  "size",
  "faceValue",
  "intendedUse",
  "assetTag",
  "barcode",
  "giveawayTier",
  "photoUrl",
] as const;

/** Problems that live in the row's details panel, which opens to show them. */
const PANEL_FIELDS = new Set(["giveawayTier", "photoUrl"]);

/** The draft field a parser field is typed into, where the names differ. */
const DRAFT_FIELD: Record<string, keyof ItemDraft> = {
  categoryKey: "categoryId",
};

/**
 * Turns the parser's `items.<index>.<field>` issues into errors on the drafts
 * they were raised against. The "Item 3: " prefix is dropped: the message is
 * shown on the row itself, and the summary re-adds the row's current number.
 */
export function issuesToItemErrors(
  issues: FieldIssue[],
  items: ItemDraft[],
): ItemErrors {
  const errors: ItemErrors = {};
  for (const issue of issues) {
    const match = /^items\.(\d+)\.(\w+)$/.exec(issue.field);
    const item = match ? items[Number(match[1])] : undefined;
    if (!match || !item) continue;
    const message = issue.error.replace(/^Item \d+: /, "");
    errors[errorKey(item.key, match[2])] =
      message.charAt(0).toUpperCase() + message.slice(1);
  }
  return errors;
}

/** The id of the control a field's problem is fixed in. */
function controlId(itemKey: string, field: string): string {
  switch (field) {
    case "description":
      return `itemDescription-${itemKey}`;
    case "categoryKey":
      return `item-${itemKey}-category`;
    case "categoryDetail":
      return `item-${itemKey}-category-detail`;
    case "photoUrl":
      return `item-${itemKey}-photoUrl`;
    case "condition":
    case "faceValue":
    case "intendedUse":
    case "giveawayTier":
      return `${field}-${itemKey}`;
    case "size":
      return `itemSize-${itemKey}`;
    default:
      // A label or barcode is scanned, not typed: the fix starts at the scan
      // button.
      return `scan-${itemKey}`;
  }
}

const errorId = (itemKey: string, field: string) =>
  `${controlId(itemKey, field)}-error`;

function focusControl(itemKey: string, field: string) {
  const element =
    document.getElementById(controlId(itemKey, field)) ??
    (field === "photoUrl"
      ? document.getElementById(`item-${itemKey}-photo`)
      : null);
  if (!element) return;
  element.focus();
  element.scrollIntoView?.({ block: "center" });
}

function isComplete(item: ItemDraft, categories: InventoryCategory[]) {
  const category = categories.find((c) => c.id === item.categoryId);
  return Boolean(
    item.description.trim() &&
    category &&
    item.condition &&
    (category.key !== OTHER_CATEGORY_KEY || item.categoryDetail.trim()),
  );
}

// One template for the column headings and every row, so they line up. Fixed
// first and last columns for the same reason: an `auto` track sizes to each
// grid's own content, and the headings row has no buttons in it.
const ROW_GRID =
  "@5xl:grid-cols-[2.5rem_minmax(9rem,1.6fr)_minmax(9rem,1.3fr)_minmax(9.5rem,1fr)_minmax(4rem,0.5fr)_minmax(5.5rem,0.6fr)_minmax(8rem,1fr)_8rem]";

function RequiredMark() {
  return <span className="text-destructive">*</span>;
}

function InlineError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  // Not an alert: the summary above announces the problems once, rather than
  // every row reading its own out at the same moment.
  return (
    <FieldError id={id} role={undefined}>
      {message}
    </FieldError>
  );
}

function OptionSelect({
  id,
  value,
  onChange,
  options,
  placeholder,
  error,
  required,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  error?: string;
  required?: boolean;
}) {
  return (
    <Select
      value={value || null}
      onValueChange={(next) => onChange((next as string) ?? "")}
    >
      <SelectTrigger
        id={id}
        className="w-full"
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      >
        <SelectValue placeholder={placeholder}>
          {(selected: string) =>
            options.find((option) => option.value === selected)?.label ??
            placeholder
          }
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * The items step of donation intake (#1975): one row per item, the required
 * and common fields inline under a single row of column headings on a wide
 * sheet, the rest behind a per-row "More details". On a narrow sheet (a phone's
 * bottom drawer) each row is a card, and a finished card that is not being
 * edited folds to a one-line summary.
 *
 * Layout follows the sheet's width, not the viewport's -- a container query --
 * so the same rows read right however wide the sheet is drawn.
 */
export function DonationItemsEditor({
  items,
  setItems,
  errors,
  setErrors,
  categories,
  giveawayTiers,
  numberedOnly,
  focusTarget,
}: {
  items: ItemDraft[];
  setItems: Dispatch<SetStateAction<ItemDraft[]>>;
  errors: ItemErrors;
  setErrors: Dispatch<SetStateAction<ItemErrors>>;
  categories: InventoryCategory[];
  giveawayTiers: GiveawayTierOption[];
  numberedOnly: boolean;
  /** Set by the form after a save that failed validation: the first problem,
   *  which takes focus. */
  focusTarget: ErrorFocusTarget | null;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [activeKey, setActiveKey] = useState<string | null>(
    () => items[0]?.key ?? null,
  );
  const [scanningKey, setScanningKey] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [isScanPending, startScanTransition] = useTransition();
  // A row just added (or unfolded) takes focus once it has rendered.
  const pendingFocus = useRef<string | null>(null);

  const issues = items.flatMap((item, index) =>
    FIELD_ORDER.flatMap((field) => {
      const message = errors[errorKey(item.key, field)];
      return message ? [{ item, index, field, message }] : [];
    }),
  );
  const itemsWithIssues = new Set(issues.map((issue) => issue.item.key)).size;

  useEffect(() => {
    if (!pendingFocus.current) return;
    document.getElementById(`itemDescription-${pendingFocus.current}`)?.focus();
    pendingFocus.current = null;
  });

  // A new object per failed save, so a second save with the same first
  // problem still moves focus there.
  useEffect(() => {
    if (focusTarget) focusControl(focusTarget.itemKey, focusTarget.field);
  }, [focusTarget]);

  function clearErrors(itemKey: string, ...fields: string[]) {
    if (!fields.some((field) => errors[errorKey(itemKey, field)])) return;
    setErrors((prev) => {
      const next = { ...prev };
      for (const field of fields) delete next[errorKey(itemKey, field)];
      return next;
    });
  }

  function updateItem<K extends keyof ItemDraft>(
    itemKey: string,
    key: K,
    value: ItemDraft[K],
  ) {
    setItems((prev) =>
      prev.map((item) =>
        item.key === itemKey ? { ...item, [key]: value } : item,
      ),
    );
    const field = Object.keys(DRAFT_FIELD).find((f) => DRAFT_FIELD[f] === key);
    // A new category can make the "Other" detail moot.
    if (key === "categoryId")
      clearErrors(itemKey, "categoryKey", "categoryDetail");
    else clearErrors(itemKey, field ?? key);
  }

  function addItem(after?: ItemDraft) {
    // A duplicate is the next pair of the same gloves: everything but what
    // belongs to one piece -- its label and its photo.
    const item = after
      ? {
          ...after,
          key: crypto.randomUUID(),
          assetTag: "",
          photoUrl: "",
        }
      : createEmptyItem();
    setItems((prev) => {
      if (!after) return [...prev, item];
      const index = prev.findIndex((other) => other.key === after.key);
      return [...prev.slice(0, index + 1), item, ...prev.slice(index + 1)];
    });
    setActiveKey(item.key);
    pendingFocus.current = item.key;
  }

  function removeItem(itemKey: string) {
    if (items.length === 1) return;
    setItems((prev) => prev.filter((item) => item.key !== itemKey));
    setErrors((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(([key]) => !key.startsWith(`${itemKey}:`)),
      ),
    );
    if (scanningKey === itemKey) setScanningKey(null);
  }

  function toggleExpanded(itemKey: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(itemKey)) next.delete(itemKey);
      else next.add(itemKey);
      return next;
    });
  }

  function toggleScanner(itemKey: string) {
    setScanMessage(null);
    setScanningKey((current) => (current === itemKey ? null : itemKey));
  }

  // A scan fills in what it identifies and never overwrites what the staffer
  // already typed: a barcode prefills a second pair of the same gloves, it
  // does not rename the first.
  function handleIntakeScan(itemKey: string, scanned: string) {
    setScanMessage(null);
    startScanTransition(async () => {
      const result = await classifyIntakeScanAction(scanned);
      if ("error" in result) {
        setScanMessage(result.error);
        return;
      }
      const scan = result.data;
      if (
        scan.kind === "asset_tag" &&
        items.some(
          (other) => other.key !== itemKey && other.assetTag === scan.code,
        )
      ) {
        setScanMessage(`Label ${scan.code} is already on another item here.`);
        return;
      }
      setItems((prev) =>
        prev.map((item) => {
          if (item.key !== itemKey) return item;
          if (scan.kind === "asset_tag")
            return { ...item, assetTag: scan.code };
          const categoryId =
            item.categoryId ||
            categories.find(
              (category) => category.key === scan.prefill?.categoryKey,
            )?.id ||
            "";
          return {
            ...item,
            barcode: scan.value,
            description: item.description || scan.prefill?.description || "",
            categoryId,
          };
        }),
      );
      clearErrors(
        itemKey,
        scan.kind === "asset_tag" ? "assetTag" : "barcode",
        "description",
        "categoryKey",
      );
      setScanningKey(null);
    });
  }

  // Enter in a row's text box moves down a row, adding one at the end -- the
  // way a spreadsheet takes a list -- rather than saving a half-entered
  // donation.
  function handleRowKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (event.key !== "Enter" || !target.dataset.rowInput) return;
    event.preventDefault();
    const index = items.findIndex(
      (item) => item.key === target.dataset.rowInput,
    );
    const next = items[index + 1];
    if (!next) {
      addItem();
      return;
    }
    setActiveKey(next.key);
    pendingFocus.current = next.key;
  }

  return (
    <div className="@container flex flex-col gap-4">
      {issues.length > 0 && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertTitle>
            {issues.length === 1
              ? "1 problem needs fixing"
              : `${issues.length} problems need fixing`}
            {itemsWithIssues > 1 ? ` across ${itemsWithIssues} items` : ""}
          </AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {issues.map((issue) => (
                <li key={errorKey(issue.item.key, issue.field)}>
                  <button
                    type="button"
                    className="text-left underline underline-offset-2"
                    onClick={() => focusControl(issue.item.key, issue.field)}
                  >
                    Item {issue.index + 1}: {issue.message}
                  </button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      <p className="app-muted text-sm">
        {numberedOnly
          ? "Scan an item's numbered code, or save it without one."
          : "A new code is created for each item when you save, unless you scan a pre-printed label."}{" "}
        Gear library items go on the public gear library; choose Giveaway for
        prize stock like vouchers or gift cards.
      </p>

      <div
        aria-hidden="true"
        className={cn(
          "app-muted hidden gap-x-3 px-3 text-xs font-medium @5xl:grid",
          ROW_GRID,
        )}
      >
        <span>#</span>
        <span>
          Description <RequiredMark />
        </span>
        <span>
          Category <RequiredMark />
        </span>
        <span>
          Condition <RequiredMark />
        </span>
        <span>Size</span>
        <span>Face value ($)</span>
        <span>Intended use</span>
        <span />
      </div>

      <div className="flex flex-col gap-2" onKeyDown={handleRowKeyDown}>
        {items.map((item, index) => {
          const number = index + 1;
          const error = (field: string) => errors[errorKey(item.key, field)];
          const rowIssues = issues.filter(
            (issue) => issue.item.key === item.key,
          ).length;
          const complete = isComplete(item, categories);
          const folded = complete && rowIssues === 0 && activeKey !== item.key;
          const panelOpen =
            expanded.has(item.key) ||
            [...PANEL_FIELDS].some((field) => error(field));
          const category = categories.find((c) => c.id === item.categoryId);
          const condition = CONDITIONS.find((c) => c.value === item.condition);
          const headingId = `item-heading-${item.key}`;
          const panelId = `item-details-${item.key}`;

          return (
            <div
              key={item.key}
              role="group"
              aria-labelledby={headingId}
              data-invalid={rowIssues > 0 || undefined}
              className="rounded-md border border-[var(--line)] p-3 data-[invalid]:border-destructive"
              onFocus={() => setActiveKey(item.key)}
            >
              {/* The folded card on a narrow sheet. A wide sheet always shows
                  the full row: there every row is one line already. */}
              {folded && (
                <button
                  type="button"
                  className="flex w-full items-center gap-2 text-left text-sm @5xl:hidden"
                  onClick={() => {
                    setActiveKey(item.key);
                    pendingFocus.current = item.key;
                  }}
                >
                  <CircleCheck aria-hidden="true" className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">
                    <span className="font-medium">Item {number}</span> ·{" "}
                    {item.description} · {category?.label} · {condition?.label}
                  </span>
                  <span className="text-xs underline">Edit</span>
                </button>
              )}

              <div
                className={cn(
                  "grid grid-cols-2 items-start gap-3 @5xl:[&_[data-slot=field-label]]:sr-only",
                  ROW_GRID,
                  folded && "hidden @5xl:grid",
                )}
              >
                <div className="flex items-center gap-2 @5xl:h-8">
                  {rowIssues > 0 ? (
                    <CircleAlert
                      aria-hidden="true"
                      className="size-4 shrink-0 text-destructive"
                    />
                  ) : complete ? (
                    <CircleCheck
                      aria-hidden="true"
                      className="size-4 shrink-0"
                    />
                  ) : (
                    <Circle
                      aria-hidden="true"
                      className="app-muted size-4 shrink-0"
                    />
                  )}
                  <h3
                    id={headingId}
                    className="text-sm font-medium @5xl:sr-only"
                  >
                    Item {number}
                  </h3>
                  {/* Under the "#" heading a bare number is the whole label. */}
                  <span
                    aria-hidden="true"
                    className="hidden text-sm font-medium @5xl:inline"
                  >
                    {number}
                  </span>
                  <span className="sr-only">
                    {rowIssues > 0
                      ? `${rowIssues} ${rowIssues === 1 ? "problem" : "problems"}`
                      : complete
                        ? "complete"
                        : "incomplete"}
                  </span>
                </div>

                <div className="flex justify-end gap-1 @5xl:order-last">
                  <Button
                    id={`scan-${item.key}`}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={scanningKey === item.key}
                    aria-label={
                      scanningKey === item.key
                        ? `Stop scanning for item ${number}`
                        : `Scan a label or barcode for item ${number}`
                    }
                    title="Scan label or barcode"
                    onClick={() => toggleScanner(item.key)}
                  >
                    <ScanLine />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-expanded={panelOpen}
                    aria-controls={panelId}
                    aria-label={`More details for item ${number}`}
                    title="More details"
                    onClick={() => toggleExpanded(item.key)}
                  >
                    {panelOpen ? <ChevronUp /> : <ChevronDown />}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Duplicate item ${number}`}
                    title="Duplicate"
                    onClick={() => addItem(item)}
                  >
                    <Copy />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove item ${number}`}
                    title="Remove"
                    disabled={items.length === 1}
                    onClick={() => removeItem(item.key)}
                  >
                    <Trash2 />
                  </Button>
                </div>

                <Field
                  className="col-span-2 @5xl:col-span-1"
                  data-invalid={error("description") ? true : undefined}
                >
                  <FieldLabel htmlFor={`itemDescription-${item.key}`} required>
                    Item description
                  </FieldLabel>
                  <Input
                    id={`itemDescription-${item.key}`}
                    data-row-input={item.key}
                    required
                    placeholder="e.g. Burton gloves, black"
                    value={item.description}
                    aria-invalid={error("description") ? true : undefined}
                    aria-describedby={
                      error("description")
                        ? errorId(item.key, "description")
                        : undefined
                    }
                    onChange={(event) =>
                      updateItem(item.key, "description", event.target.value)
                    }
                  />
                  <InlineError
                    id={errorId(item.key, "description")}
                    message={error("description")}
                  />
                </Field>

                <div className="col-span-2 flex flex-col gap-3 @md:col-span-1">
                  <CategorySelect
                    categories={categories}
                    categoryId={item.categoryId}
                    detail={item.categoryDetail}
                    idPrefix={`item-${item.key}`}
                    error={error("categoryKey")}
                    detailError={error("categoryDetail")}
                    onCategoryChange={(value) =>
                      updateItem(item.key, "categoryId", value)
                    }
                    onDetailChange={(value) =>
                      updateItem(item.key, "categoryDetail", value)
                    }
                  />
                </div>

                <Field
                  className="col-span-2 @md:col-span-1"
                  data-invalid={error("condition") ? true : undefined}
                >
                  <FieldLabel htmlFor={`condition-${item.key}`} required>
                    Condition
                  </FieldLabel>
                  <OptionSelect
                    id={`condition-${item.key}`}
                    required
                    value={item.condition}
                    onChange={(value) =>
                      updateItem(item.key, "condition", value)
                    }
                    options={CONDITIONS}
                    placeholder="Select a condition"
                    error={error("condition")}
                  />
                  <InlineError
                    id={errorId(item.key, "condition")}
                    message={error("condition")}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor={`itemSize-${item.key}`}>Size</FieldLabel>
                  <Input
                    id={`itemSize-${item.key}`}
                    data-row-input={item.key}
                    value={item.size}
                    onChange={(event) =>
                      updateItem(item.key, "size", event.target.value)
                    }
                  />
                </Field>

                <Field data-invalid={error("faceValue") ? true : undefined}>
                  <FieldLabel htmlFor={`faceValue-${item.key}`}>
                    Face value ($)
                  </FieldLabel>
                  <Input
                    id={`faceValue-${item.key}`}
                    data-row-input={item.key}
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    value={item.faceValue}
                    aria-invalid={error("faceValue") ? true : undefined}
                    aria-describedby={
                      error("faceValue")
                        ? errorId(item.key, "faceValue")
                        : undefined
                    }
                    onChange={(event) =>
                      updateItem(item.key, "faceValue", event.target.value)
                    }
                  />
                  <InlineError
                    id={errorId(item.key, "faceValue")}
                    message={error("faceValue")}
                  />
                </Field>

                <Field
                  className="col-span-2 @5xl:col-span-1"
                  data-invalid={error("intendedUse") ? true : undefined}
                >
                  <FieldLabel htmlFor={`intendedUse-${item.key}`}>
                    Intended use
                  </FieldLabel>
                  <OptionSelect
                    id={`intendedUse-${item.key}`}
                    value={item.intendedUse}
                    onChange={(value) =>
                      updateItem(item.key, "intendedUse", value)
                    }
                    options={INTENDED_USES}
                    placeholder="Select an intended use"
                    error={error("intendedUse")}
                  />
                  <InlineError
                    id={errorId(item.key, "intendedUse")}
                    message={error("intendedUse")}
                  />
                </Field>
              </div>

              {(item.assetTag ||
                item.barcode ||
                error("assetTag") ||
                error("barcode")) && (
                <div
                  className={cn(
                    "mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm",
                    folded && "hidden @5xl:flex",
                  )}
                >
                  {item.assetTag && (
                    <span className="flex items-center gap-1">
                      Pre-printed label {item.assetTag}.
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => updateItem(item.key, "assetTag", "")}
                      >
                        Clear label
                      </Button>
                    </span>
                  )}
                  {item.barcode && (
                    <span className="flex items-center gap-1">
                      Barcode {item.barcode}.
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => updateItem(item.key, "barcode", "")}
                      >
                        Clear barcode
                      </Button>
                    </span>
                  )}
                  <InlineError
                    id={errorId(item.key, "assetTag")}
                    message={error("assetTag") ?? error("barcode")}
                  />
                </div>
              )}

              {/* Mounted only while open, so closing stops the camera. */}
              {scanningKey === item.key && (
                <div className="mt-3 flex flex-col gap-2">
                  <TagScanner
                    onScan={(scanned) => handleIntakeScan(item.key, scanned)}
                    busy={isScanPending}
                    idPrefix={`intake-${item.key}`}
                  />
                  <div aria-live="polite">
                    {scanMessage && (
                      <Alert variant="destructive">
                        <AlertDescription>{scanMessage}</AlertDescription>
                      </Alert>
                    )}
                  </div>
                </div>
              )}

              <div
                id={panelId}
                hidden={!panelOpen}
                className="mt-3 grid gap-3 border-t border-[var(--line)] pt-3 @md:grid-cols-2 @5xl:grid-cols-4"
              >
                <Field>
                  <FieldLabel htmlFor={`gender-${item.key}`}>Gender</FieldLabel>
                  <OptionSelect
                    id={`gender-${item.key}`}
                    value={item.gender}
                    onChange={(value) => updateItem(item.key, "gender", value)}
                    options={GENDERS}
                    placeholder="Select a gender"
                  />
                </Field>

                {giveawayTiers.length > 0 && (
                  <Field>
                    <FieldLabel htmlFor={`giveawayTier-${item.key}`}>
                      Giveaway tier
                    </FieldLabel>
                    <OptionSelect
                      id={`giveawayTier-${item.key}`}
                      value={item.giveawayTier}
                      onChange={(value) =>
                        updateItem(item.key, "giveawayTier", value)
                      }
                      options={giveawayTiers.map((tier) => ({
                        value: tier.key,
                        label: tier.label,
                      }))}
                      placeholder="Match on item type"
                    />
                    <FieldDescription>
                      Sets how many tickets this item earns. Left unset, the
                      tier is matched from the item type.
                    </FieldDescription>
                  </Field>
                )}

                <Field>
                  <FieldLabel htmlFor={`itemNotes-${item.key}`}>
                    Item notes
                  </FieldLabel>
                  <Textarea
                    id={`itemNotes-${item.key}`}
                    rows={2}
                    value={item.notes}
                    onChange={(event) =>
                      updateItem(item.key, "notes", event.target.value)
                    }
                  />
                </Field>

                <div className="flex flex-col gap-2">
                  <PhotoUploadField
                    idPrefix={`item-${item.key}`}
                    value={item.photoUrl}
                    onChange={(url) => updateItem(item.key, "photoUrl", url)}
                  />
                  <InlineError
                    id={errorId(item.key, "photoUrl")}
                    message={error("photoUrl")}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Button
        type="button"
        variant="secondary"
        className="self-start"
        onClick={() => addItem()}
      >
        + Add another item
      </Button>
    </div>
  );
}
