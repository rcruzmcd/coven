import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, use, useEffect, useState } from "react";
import * as actualNavigation from "next/navigation";
import type { InventoryItem } from "../inventory-shared";

/** What `router.refresh()` does in this file; the harness points it at its page. */
let refresh: () => void = () => {};

mock.module("next/navigation", () => ({
  ...actualNavigation,
  useRouter: () => ({ push: () => {}, refresh: () => refresh() }),
}));

type Result = { error: string } | { success: true };
let saveResult: Promise<Result> = Promise.resolve({ success: true });
const updateInventoryItemAction = mock(() => saveResult);

// The action module pulls in the server Supabase client.
mock.module("../actions", () => ({ updateInventoryItemAction }));

const { EditInventorySheet } = await import("./edit-inventory-sheet");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const item: InventoryItem = {
  id: "11111111-1111-4111-8111-111111111111",
  description: "Winter jacket",
  type: null,
  category_id: null,
  category_key: null,
  category_label: null,
  category_group_label: null,
  size: "M",
  gender: "unisex",
  condition: "good",
  face_value: 40,
  status: "available",
  intended_use: "gear_library",
  photo_url: null,
  notes: null,
  assetTag: null,
  holdRequester: null,
  holdNotes: null,
  holdRequest: null,
};

function Page({ data }: { data: Promise<string> }) {
  return <p>{`page: ${use(data)}`}</p>;
}

/** The item page under the sheet; a refresh hands it `nextPage`. */
function Harness({ nextPage }: { nextPage: Promise<string> }) {
  const [data, setData] = useState<Promise<string>>(() =>
    Object.assign(Promise.resolve("old"), {
      status: "fulfilled",
      value: "old",
    }),
  );
  useEffect(() => {
    refresh = () => setData(nextPage);
  }, [nextPage]);
  return (
    <>
      <Suspense fallback={<p>fallback</p>}>
        <Page data={data} />
      </Suspense>
      <EditInventorySheet item={item} categories={[]} />
    </>
  );
}

async function openAndSave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Edit item" }));
  const description = await screen.findByLabelText(/Item description/);
  await user.clear(description);
  await user.type(description, "Winter parka");
  // The Save button sits in the footer, outside the <form>, and submits it
  // through `form=`, which happy-dom does not follow.
  fireEvent.submit(description.closest("form")!);
}

beforeEach(() => {
  updateInventoryItemAction.mockClear();
});

describe("EditInventorySheet", () => {
  test("stays open and pending until the refreshed page commits (#1951)", async () => {
    const user = userEvent.setup();
    const save = deferred<Result>();
    const page = deferred<string>();
    saveResult = save.promise;
    render(<Harness nextPage={page.promise} />);

    await openAndSave(user);
    const saving = await screen.findByRole("button", { name: /Saving/ });
    expect(saving).toBeDisabled();

    await act(async () => save.resolve({ success: true }));
    // The action is done but the page has not refreshed: the sheet holds.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Saving/ })).toBeDisabled();
    expect(screen.getByText("page: old")).toBeInTheDocument();

    // Escape cannot dismiss it mid-save.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await act(async () => page.resolve("new"));
    expect(await screen.findByText("page: new")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  test("an error result keeps the sheet open with the message", async () => {
    const user = userEvent.setup();
    saveResult = Promise.resolve({ error: "Could not save the item." });
    render(<Harness nextPage={Promise.resolve("new")} />);

    await openAndSave(user);
    expect(
      await screen.findByText("Could not save the item."),
    ).toBeInTheDocument();
    // The message lands a beat before the transition ends, and a slow CI
    // runner can take longer than the default 1s to end it.
    expect(
      await screen.findByRole(
        "button",
        { name: "Save changes" },
        { timeout: 4_000 },
      ),
    ).not.toBeDisabled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("page: old")).toBeInTheDocument();
  });
});
