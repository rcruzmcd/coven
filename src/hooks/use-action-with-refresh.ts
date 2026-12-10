"use client";

import { useCallback, useTransition } from "react";
import { useRouter } from "next/navigation";

type ActionResult = { error: string } | object;

type RunOptions<R> = {
  /** A failed result: the surface stays open, and `isPending` drops. */
  onError?: (message: string) => void;
  /**
   * Runs inside the same transition as `router.refresh()`, so state it sets
   * (closing the sheet, clearing a form) commits in the same frame as the
   * refreshed page, never before it.
   */
  onSuccess?: (result: Exclude<R, { error: string }>) => void;
};

/**
 * Runs a Server Action and, when it succeeds, refreshes the route and closes
 * the surface together (#1951).
 *
 * In React 19 a state update after an `await` inside `startTransition` is no
 * longer part of that transition, so the old pattern -- `await action();
 * setOpen(false); router.refresh();` -- dropped `isPending` and closed the
 * sheet while the page underneath still showed the old values. Wrapping the
 * refresh and the close in a nested `startTransition` keeps `isPending` true
 * until the refreshed page commits.
 *
 * While `isPending` holds, a caller should refuse to close (guard its
 * `onOpenChange`) and make its fields `inert`.
 */
export function useActionWithRefresh() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const run = useCallback(
    <R extends ActionResult>(
      action: () => Promise<R>,
      { onError, onSuccess }: RunOptions<R> = {},
    ) => {
      startTransition(async () => {
        const result = await action();
        if ("error" in result && typeof result.error === "string") {
          onError?.(result.error);
          return;
        }
        startTransition(() => {
          router.refresh();
          onSuccess?.(result as Exclude<R, { error: string }>);
        });
      });
    },
    [router],
  );

  return { isPending, run };
}
