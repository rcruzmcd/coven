/**
 * The vocabulary of a public gear request (#1032): how it can be delivered,
 * where it stands, and the per-tenant settings that decide what the public
 * form offers and what the confirmation email says.
 *
 * Nothing server-side is imported, like `@/lib/notifications/kinds`: the
 * public checkout form, the portal settings panel and the server actions all
 * import this, and none of the client ones may drag a Supabase client into
 * the browser bundle.
 *
 * Money is never platform vocabulary here. Chatter Snow takes Zelle and Venmo
 * for postage; that is two rows in its `gear_requests.payment_methods`
 * setting, and the next tenant configures whatever it accepts.
 */

import {
  parsePaymentMethods,
  type PaymentMethod,
  type PaymentMethodOption,
} from "@/lib/payment-methods";

export const SHIPPING_ENABLED_SETTING_KEY = "gear_requests.shipping_enabled";
export const PAYMENT_METHODS_SETTING_KEY = "gear_requests.payment_methods";
export const MEETUP_INSTRUCTIONS_SETTING_KEY =
  "gear_requests.meetup_instructions";
export const SHIPPING_INSTRUCTIONS_SETTING_KEY =
  "gear_requests.shipping_instructions";
export const PASSPHRASE_REQUIRED_SETTING_KEY =
  "gear_requests.passphrase_required";
export const PASSPHRASE_SETTING_KEY = "gear_requests.passphrase";
export const PASSPHRASE_HELP_TEXT_SETTING_KEY =
  "gear_requests.passphrase_help_text";

export type DeliveryMethod = "meetup" | "shipping";

export const DELIVERY_METHODS: readonly {
  value: DeliveryMethod;
  label: string;
  description: string;
}[] = [
  {
    value: "meetup",
    label: "Meet up in person",
    description: "We'll arrange a time and place to hand it over.",
  },
  {
    value: "shipping",
    label: "Ship it to me",
    description:
      "You cover the postage. We'll weigh the package, send you the amount, and post it once it's paid.",
  },
];

export function isDeliveryMethod(value: string): value is DeliveryMethod {
  return DELIVERY_METHODS.some((method) => method.value === value);
}

export function deliveryMethodLabel(value: string): string {
  return (
    DELIVERY_METHODS.find((method) => method.value === value)?.label ?? value
  );
}

export type GearRequestStatus =
  "new" | "quoted" | "paid" | "fulfilled" | "cancelled";

export const GEAR_REQUEST_STATUSES: readonly {
  value: GearRequestStatus;
  label: string;
}[] = [
  { value: "new", label: "New" },
  { value: "quoted", label: "Quoted" },
  { value: "paid", label: "Paid" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "cancelled", label: "Cancelled" },
];

export function isGearRequestStatus(value: string): value is GearRequestStatus {
  return GEAR_REQUEST_STATUSES.some((status) => status.value === value);
}

export function gearRequestStatusLabel(value: string): string {
  return (
    GEAR_REQUEST_STATUSES.find((status) => status.value === value)?.label ??
    value
  );
}

/** Fulfilled and cancelled are terminal: set_gear_request_status() refuses both. */
export function isOpenGearRequest(status: string): boolean {
  return status !== "fulfilled" && status !== "cancelled";
}

/** A movement carrying a request's id, as the request detail reads it. */
export type RequestMovement = {
  movement_type: string;
  occurred_at: string;
  created_at: string;
  item_id: string | null;
};

/**
 * The type of the latest of a request's own movements for one item. On a
 * fulfilled request `distributed` is the handover and `other` a return to the
 * shelf afterwards (#1567) -- unlike the item's current status, neither
 * changes when the item later moves on through someone else's request.
 */
export function latestRequestMovementType(
  movements: readonly RequestMovement[],
  itemId: string,
): string | null {
  let latest: RequestMovement | null = null;
  for (const movement of movements) {
    if (movement.item_id !== itemId) continue;
    if (
      !latest ||
      movement.occurred_at > latest.occurred_at ||
      (movement.occurred_at === latest.occurred_at &&
        movement.created_at > latest.created_at)
    ) {
      latest = movement;
    }
  }
  return latest?.movement_type ?? null;
}

export type GearRequestSettings = {
  shippingEnabled: boolean;
  paymentMethods: PaymentMethod[];
  meetupInstructions: string;
  shippingInstructions: string;
  /**
   * Whether a visitor must enter the tenant's passphrase before adding to the
   * cart (#1536). Off for every tenant until one turns it on.
   */
  passphraseRequired: boolean;
  /**
   * A shared gate code staff give out, not a credential: stored readable so
   * they can read it back. Empty unless the reader holds inventory:manage.
   */
  passphrase: string;
  /** The tenant's own words on how to get the passphrase, shown in the dialog. */
  passphraseHelpText: string;
};

export const DEFAULT_GEAR_REQUEST_SETTINGS: GearRequestSettings = {
  shippingEnabled: false,
  paymentMethods: [],
  meetupInstructions: "",
  shippingInstructions: "",
  passphraseRequired: false,
  passphrase: "",
  passphraseHelpText: "",
};

export const MAX_DELIVERY_INSTRUCTIONS_LENGTH = 2000;
/** The limits set_gear_request_passphrase() enforces (#1536). */
export const MAX_PASSPHRASE_LENGTH = 100;
export const MAX_PASSPHRASE_HELP_TEXT_LENGTH = 500;

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** The shape get_gear_request_settings() returns, made safe to render. */
export function parseGearRequestSettings(value: unknown): GearRequestSettings {
  if (!value || typeof value !== "object") return DEFAULT_GEAR_REQUEST_SETTINGS;
  const record = value as Record<string, unknown>;
  return {
    shippingEnabled: record.shipping_enabled === true,
    paymentMethods: parsePaymentMethods(record.payment_methods),
    meetupInstructions: asString(record.meetup_instructions),
    shippingInstructions: asString(record.shipping_instructions),
    passphraseRequired: record.passphrase_required === true,
    passphrase: asString(record.passphrase),
    passphraseHelpText: asString(record.passphrase_help_text),
  };
}

/**
 * What the public cart is told. Whether a passphrase is asked for and how to
 * get one -- never the passphrase itself, which the view does not select.
 */
export type PublicGearRequestOptions = {
  shippingEnabled: boolean;
  paymentMethods: PaymentMethodOption[];
  passphraseRequired: boolean;
  passphraseHelpText: string;
};

export const DEFAULT_PUBLIC_GEAR_REQUEST_OPTIONS: PublicGearRequestOptions = {
  shippingEnabled: false,
  paymentMethods: [],
  passphraseRequired: false,
  passphraseHelpText: "",
};

/**
 * Whether shipping is genuinely on offer.
 *
 * Shipping needs somewhere to send the postage bill, so a tenant that has
 * turned it on and configured no payment method is not offering it. Here
 * rather than in the form, because more than one part of the checkout has to
 * agree about it -- which fields render, and whether any of them is required.
 */
export function shippingOffered(options: PublicGearRequestOptions): boolean {
  return options.shippingEnabled && options.paymentMethods.length > 0;
}

/** The `public_gear_request_settings` view's rows, resolved. */
export function resolvePublicGearRequestOptions(
  rows: readonly { slot: string; value: unknown }[],
): PublicGearRequestOptions {
  const bySlot = new Map(rows.map((row) => [row.slot, row.value]));
  return {
    shippingEnabled: bySlot.get("shipping_enabled") === true,
    paymentMethods: parsePaymentMethods(bySlot.get("payment_methods")).map(
      ({ key, label }) => ({ key, label }),
    ),
    passphraseRequired: bySlot.get("passphrase_required") === true,
    passphraseHelpText: asString(bySlot.get("passphrase_help_text")).trim(),
  };
}

export type ShippingAddress = {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  region: string | null;
  postal_code: string | null;
  country: string | null;
};

/** The address as postal lines, blanks dropped. Empty for a meetup. */
export function shippingAddressLines(address: ShippingAddress): string[] {
  const cityLine = [address.city, address.region]
    .filter((part) => part && part.trim())
    .join(", ");
  const cityAndPostal = [cityLine, address.postal_code]
    .filter((part) => part && part.trim())
    .join(" ");
  return [
    address.name,
    address.line1,
    address.line2,
    cityAndPostal,
    address.country,
  ].filter((line): line is string => Boolean(line && line.trim()));
}
