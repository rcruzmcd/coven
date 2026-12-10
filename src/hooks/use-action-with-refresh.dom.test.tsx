import { describe, expect, mock, test } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense, use, useEffect, useState } from "react";

/** What `router.refresh()` does in this file; each test points it somewhere. */
let refresh: () => void = () => {};

mock.module("next/navigation", () => ({
  useRouter: () => ({ refresh: () => refresh() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));

const { useActionWithRefresh } = await import("./use-action-with-refresh");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function resolved<T>(value: T): Promise<T> {
  // A promise React can read on first render without suspending.
  return Object.assign(Promise.resolve(value), {
    status: "fulfilled",
    value,
  });
}

/** The page under the sheet: suspends on whatever the refresh hands it. */
function Page({ data }: { data: Promise<string> }) {
  return <p>{`page: ${use(data)}`}</p>;
}

function Harness({
  action,
  onRefresh,
  withToast = false,
}: {
  action: () => Promise<{ error: string } | { success: true }>;
  onRefresh: () => Promise<string>;
  withToast?: boolean;
}) {
  const [data, setData] = useState(() => resolved("old"));
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run, runWithToast } = useActionWithRefresh();
  useEffect(() => {
    refresh = () => setData(onRefresh());
  }, [onRefresh]);

  return (
    <>
      <Suspense fallback={<p>fallback</p>}>
        <Page data={data} />
      </Suspense>
      <p>{`open: ${open}`}</p>
      <p>{`pending: ${isPending}`}</p>
      <p>{`error: ${error ?? "none"}`}</p>
      <button
        type="button"
        onClick={() =>
          withToast
            ? runWithToast(action, {
                success: "Saved the thing.",
                onError: setError,
                onSuccess: () => setOpen(false),
              })
            : run(action, {
                onError: setError,
                onSuccess: () => setOpen(false),
              })
        }
      >
        Save
      </button>
    </>
  );
}

describe("useActionWithRefresh", () => {
  test("stays pending until the refreshed page commits, then closes with it", async () => {
    const save = deferred<{ success: true }>();
    const page = deferred<string>();
    const onRefresh = mock(() => page.promise);
    render(<Harness action={() => save.promise} onRefresh={onRefresh} />);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("pending: true")).toBeInTheDocument();

    await act(async () => save.resolve({ success: true }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    // The refresh is in flight: still pending, still open, old page still up.
    expect(screen.getByText("pending: true")).toBeInTheDocument();
    expect(screen.getByText("open: true")).toBeInTheDocument();
    expect(screen.getByText("page: old")).toBeInTheDocument();
    expect(screen.queryByText("fallback")).not.toBeInTheDocument();

    await act(async () => page.resolve("new"));
    expect(await screen.findByText("page: new")).toBeInTheDocument();
    expect(screen.getByText("open: false")).toBeInTheDocument();
    expect(screen.getByText("pending: false")).toBeInTheDocument();
  });

  test("an error result keeps the surface open and does not refresh", async () => {
    const onRefresh = mock(() => resolved("new"));
    render(
      <Harness
        action={async () => ({ error: "Could not save." })}
        onRefresh={onRefresh}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("error: Could not save."),
    ).toBeInTheDocument();
    // The error commits a beat before the transition ends.
    expect(
      await screen.findByText("pending: false", {}, { timeout: 4_000 }),
    ).toBeInTheDocument();
    expect(screen.getByText("open: true")).toBeInTheDocument();
    expect(screen.getByText("page: old")).toBeInTheDocument();
    expect(onRefresh).not.toHaveBeenCalled();
  });

  test("runWithToast also closes only with the refreshed page", async () => {
    const page = deferred<string>();
    render(
      <Harness
        withToast
        action={async () => ({ success: true })}
        onRefresh={() => page.promise}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {});
    expect(screen.getByText("pending: true")).toBeInTheDocument();
    expect(screen.getByText("open: true")).toBeInTheDocument();

    await act(async () => page.resolve("new"));
    expect(await screen.findByText("page: new")).toBeInTheDocument();
    expect(screen.getByText("open: false")).toBeInTheDocument();
    expect(screen.getByText("pending: false")).toBeInTheDocument();
  });

  test("a thrown action reports the fallback message and stays open", async () => {
    render(
      <Harness
        action={async () => {
          throw new Error("network");
        }}
        onRefresh={() => resolved("new")}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("error: Something went wrong. Please try again."),
    ).toBeInTheDocument();
    expect(screen.getByText("open: true")).toBeInTheDocument();
  });
});
