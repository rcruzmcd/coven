"use client";

import { useCallback, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  readActionError,
  runAction,
  type ActionResult,
  type RunActionOptions,
} from "@/components/portal/action-toast";

type Succeeded<T> = Exclude<T, { error: unknown }>;

const FALLBACK_ERROR = "Something went wrong. Please try again.";

type RunOptions<R> = {
  /** A failed (or thrown) result: the surface stays open, and `isPending` drops. */
  onError?: (message: string) => void;
  /**
   * Runs inside the same transition as `router.refresh()`, so state it sets
   * (closing the sheet, clearing a form) commits in the same frame as the
   * refreshed page, never before it.
   */
  onSuccess?: (result: Succeeded<R>) => void;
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

  /** Refresh the route and run `then` as one transition: they commit together.
   *  Called from outside a transition it still holds `isPending`. */
  const refreshThen = useCallback(
    (then?: () => void) => {
      startTransition(() => {
        router.refresh();
        then?.();
      });
    },
    [router],
  );

  /**
   * For an action whose result the surface reads itself: `onError` gets the
   * message (an inline Alert, usually), `onSuccess` closes.
   */
  const run = useCallback(
    <R extends ActionResult>(
      action: () => Promise<R>,
      { onError, onSuccess }: RunOptions<R> = {},
    ) => {
      startTransition(async () => {
        let result: R;
        try {
          result = await action();
        } catch {
          onError?.(FALLBACK_ERROR);
          return;
        }
        const message = readActionError(result);
        if (message) {
          onError?.(message);
          return;
        }
        refreshThen(() => onSuccess?.(result as Succeeded<R>));
      });
    },
    [refreshThen],
  );

  /**
   * `runAction` (toast receipt, `onError` or a toast on failure) with its
   * `onSuccess` moved into the refresh transition.
   */
  const runWithToast = useCallback(
    <R extends ActionResult>(
      action: () => Promise<R>,
      { onSuccess, ...options }: RunActionOptions<R>,
    ) => {
      startTransition(async () => {
        await runAction(action, {
          ...options,
          onSuccess: (result) => refreshThen(() => onSuccess?.(result)),
        });
      });
    },
    [refreshThen],
  );

  /**
   * `refreshThen` and `startTransition` are for a surface with steps of its
   * own (a scan-and-assign run) that shares this pending flag: start a step
   * that needs no refresh with `startTransition`, and close with
   * `refreshThen(() => setOpen(false))`.
   */
  return { isPending, run, runWithToast, refreshThen, startTransition };
}
