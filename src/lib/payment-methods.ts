/**
 * How a tenant takes payment outside the system (Zelle, Venmo): a short list
 * of labelled methods. Gear requests keep one for postage
 * (`gear_requests.payment_methods`) and partner rides another
 * (`partner_rides.payment_methods`, #2003), in this one shape. Record-only:
 * nothing here moves money.
 *
 * Zero runtime imports on purpose: public forms and portal panels share it.
 */

/**
 * One way a tenant accepts payment outside the system. `key` is what a record
 * stores and what a public form submits; `label` is what the payer sees;
 * `handle` and `instructions` reach
 * a gear requester only once they have asked, and a partner ride's on the
 * registration form's review step (#2004).
 */
export type PaymentMethod = {
  key: string;
  label: string;
  handle: string;
  instructions: string;
};

/** What the public form is told: the key and the label, nothing else. */
export type PaymentMethodOption = { key: string; label: string };

export const MAX_PAYMENT_METHODS = 6;
export const MAX_PAYMENT_METHOD_LABEL_LENGTH = 60;
export const MAX_PAYMENT_METHOD_HANDLE_LENGTH = 120;
export const MAX_PAYMENT_METHOD_INSTRUCTIONS_LENGTH = 1000;

/** The rule both settings' writers enforce on a method's key. */
export const PAYMENT_METHOD_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,49}$/;

/**
 * A key from a label: "Zelle" -> "zelle", "Cash App" -> "cash-app". The key
 * is what a record stores, so it must not change when the label is edited;
 * the editor derives it once, when the method is added.
 */
export function paymentMethodKeyFor(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** An edited list ready to save: a new method gets its key, once. */
export function withPaymentMethodKeys(
  methods: readonly PaymentMethod[],
): PaymentMethod[] {
  return methods.map((method) => ({
    ...method,
    key: method.key || paymentMethodKeyFor(method.label),
  }));
}

export const PAYMENT_METHODS_INVALID_MESSAGE =
  "Each payment method needs a name, and the names must be distinct.";

/** Tolerant: a malformed entry is dropped rather than failing the whole read. */
export function parsePaymentMethods(value: unknown): PaymentMethod[] {
  if (!Array.isArray(value)) return [];
  const methods: PaymentMethod[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const key = asString(record.key);
    const label = asString(record.label).trim();
    if (!PAYMENT_METHOD_KEY_PATTERN.test(key) || !label || seen.has(key))
      continue;
    seen.add(key);
    methods.push({
      key,
      label,
      handle: asString(record.handle).trim(),
      instructions: asString(record.instructions).trim(),
    });
  }
  return methods;
}

/** A typed list, trimmed and checked, or the sentence saying what is wrong. */
export function validatePaymentMethods(
  input: readonly PaymentMethod[],
): { data: PaymentMethod[] } | { error: string } {
  if (input.length > MAX_PAYMENT_METHODS) {
    return { error: `List up to ${MAX_PAYMENT_METHODS} payment methods.` };
  }
  const seen = new Set<string>();
  const methods: PaymentMethod[] = [];
  for (const method of input) {
    const label = method.label.trim();
    if (!label) return { error: "Each payment method needs a name." };
    if (label.length > MAX_PAYMENT_METHOD_LABEL_LENGTH) {
      return {
        error: `Payment method names must be ${MAX_PAYMENT_METHOD_LABEL_LENGTH} characters or fewer.`,
      };
    }
    if (!PAYMENT_METHOD_KEY_PATTERN.test(method.key) || seen.has(method.key)) {
      return { error: PAYMENT_METHODS_INVALID_MESSAGE };
    }
    seen.add(method.key);
    const handle = method.handle.trim();
    const instructions = method.instructions.trim();
    if (handle.length > MAX_PAYMENT_METHOD_HANDLE_LENGTH) {
      return {
        error: `Handles must be ${MAX_PAYMENT_METHOD_HANDLE_LENGTH} characters or fewer.`,
      };
    }
    if (instructions.length > MAX_PAYMENT_METHOD_INSTRUCTIONS_LENGTH) {
      return {
        error: `Payment instructions must be ${MAX_PAYMENT_METHOD_INSTRUCTIONS_LENGTH} characters or fewer.`,
      };
    }
    methods.push({ key: method.key, label, handle, instructions });
  }
  return { data: methods };
}
