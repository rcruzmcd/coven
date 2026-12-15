import { describe, expect, test } from "bun:test";
import { isSignInCodeLength, normalizeSignInCode } from "./sign-in-code";

describe("normalizeSignInCode", () => {
  test("keeps every digit of a pasted code", () => {
    expect(normalizeSignInCode(" 123-456 ")).toBe("123456");
    expect(normalizeSignInCode("1234 5678")).toBe("12345678");
    expect(normalizeSignInCode("abc")).toBe("");
  });
});

describe("isSignInCodeLength", () => {
  test("accepts any length Auth's Email OTP Length allows, 6 to 10", () => {
    expect(isSignInCodeLength("123456")).toBe(true);
    expect(isSignInCodeLength("12345678")).toBe(true);
    expect(isSignInCodeLength("1234567890")).toBe(true);
  });

  test("refuses a code shorter or longer than Auth can mint", () => {
    expect(isSignInCodeLength("12345")).toBe(false);
    expect(isSignInCodeLength("12345678901")).toBe(false);
  });
});
