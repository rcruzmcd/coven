import { expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { RegisteredOrForm } from "./registered-or-form";

const show = (registered: boolean) => (
  <RegisteredOrForm
    registered={registered ? <p>registered</p> : null}
    form={<p>form</p>}
  />
);

test("keeps the form when registering refreshes the page (#2017)", () => {
  const { rerender } = render(show(false));
  rerender(show(true));
  expect(screen.getByText("form")).toBeVisible();
});

test("opens on an existing registration, and offers the form once it is cancelled", () => {
  const { rerender } = render(show(true));
  expect(screen.getByText("registered")).toBeVisible();
  rerender(show(false));
  expect(screen.getByText("form")).toBeVisible();
});
