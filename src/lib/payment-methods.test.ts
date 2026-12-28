import { describe, expect, test } from "bun:test";
import {
  MAX_PAYMENT_METHODS,
  parsePaymentMethods,
  paymentMethodKeyFor,
  validatePaymentMethods,
  withPaymentMethodKeys,
} from "./payment-methods";

describe("parsePaymentMethods", () => {
  test("keeps well-formed entries in order and trims their text", () => {
    expect(
      parsePaymentMethods([
        {
          key: "zelle",
          label: " Zelle ",
          handle: " 555-0100 ",
          instructions: "",
        },
        {
          key: "venmo",
          label: "Venmo",
          handle: "@chatter",
          instructions: " Add a note. ",
        },
      ]),
    ).toEqual([
      { key: "zelle", label: "Zelle", handle: "555-0100", instructions: "" },
      {
        key: "venmo",
        label: "Venmo",
        handle: "@chatter",
        instructions: "Add a note.",
      },
    ]);
  });

  test("drops entries with a bad key, no label, or a repeated key", () => {
    expect(
      parsePaymentMethods([
        { key: "Zelle", label: "Zelle" },
        { key: "venmo", label: "  " },
        { key: "cash", label: "Cash" },
        { key: "cash", label: "Cash again" },
        "not an object",
        null,
      ]),
    ).toEqual([{ key: "cash", label: "Cash", handle: "", instructions: "" }]);
  });

  test("answers nothing for anything that is not an array", () => {
    expect(parsePaymentMethods(null)).toEqual([]);
    expect(parsePaymentMethods({ key: "zelle", label: "Zelle" })).toEqual([]);
    expect(parsePaymentMethods("zelle")).toEqual([]);
  });
});

describe("paymentMethodKeyFor", () => {
  test("slugs a label", () => {
    expect(paymentMethodKeyFor("Zelle")).toBe("zelle");
    expect(paymentMethodKeyFor("  Cash App  ")).toBe("cash-app");
    expect(paymentMethodKeyFor("PayPal (friends & family)")).toBe(
      "paypal-friends-family",
    );
  });
});

describe("withPaymentMethodKeys", () => {
  test("keys a new method and leaves a renamed one's key alone", () => {
    const method = { handle: "", instructions: "" };
    expect(
      withPaymentMethodKeys([
        { ...method, key: "", label: "Cash App" },
        { ...method, key: "zelle", label: "Zelle (preferred)" },
      ]).map((entry) => entry.key),
    ).toEqual(["cash-app", "zelle"]);
  });
});

describe("validatePaymentMethods", () => {
  const method = (key: string, extra = {}) => ({
    key,
    label: key,
    handle: "",
    instructions: "",
    ...extra,
  });

  test("trims what it accepts", () => {
    expect(
      validatePaymentMethods([method("venmo", { handle: " @org " })]),
    ).toEqual({ data: [method("venmo", { handle: "@org" })] });
  });

  test("refuses a blank name, a repeated key, long text and a long list", () => {
    for (const input of [
      [method("venmo", { label: " " })],
      [method("venmo"), method("venmo")],
      [method("venmo", { handle: "x".repeat(121) })],
      Array.from({ length: MAX_PAYMENT_METHODS + 1 }, (_, i) =>
        method(`method-${i}`),
      ),
    ]) {
      expect(validatePaymentMethods(input)).toHaveProperty("error");
    }
  });
});
