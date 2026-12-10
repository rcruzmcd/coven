"use client";

import { useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { askToAcknowledgeAsIsAction } from "../actions";

/**
 * Email this requester their own link to acknowledge as-is (#1518). Off, with
 * the reason beside it, when there is no address or org email is switched
 * off -- #1502's shape.
 */
export function AskAsIsButton({
  requestId,
  asked,
  disabledReason,
}: {
  requestId: string;
  /** A link has been sent already: the button sends a fresh one. */
  asked: boolean;
  disabledReason?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const { isPending, runWithToast } = useActionWithRefresh();

  function handleClick() {
    setError(null);
    runWithToast(() => askToAcknowledgeAsIsAction(requestId), {
      success: "Sent. The requester has their own link for 30 days.",
      onError: setError,
    });
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="w-fit"
        onClick={handleClick}
        disabled={isPending || Boolean(disabledReason)}
      >
        {isPending ? <Spinner className="size-4" /> : null}
        {asked ? "Ask again to acknowledge as-is" : "Ask to acknowledge as-is"}
      </Button>
      {disabledReason ? (
        <p className="app-muted text-xs">{disabledReason}</p>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
