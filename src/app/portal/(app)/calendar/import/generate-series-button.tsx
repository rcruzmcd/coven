"use client";

import { useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Button } from "@/components/ui/button";
import { generateNextYearInstanceAction } from "../recurrence-actions";
import { Spinner } from "@/components/ui/spinner";
import { keepFocusOnRemoval } from "@/lib/focus-on-removal";

export function GenerateSeriesButton({ itemId }: { itemId: string }) {
  const { isPending, runWithToast } = useActionWithRefresh();
  const [error, setError] = useState<string | null>(null);

  function handleGenerate() {
    setError(null);
    runWithToast(() => generateNextYearInstanceAction(itemId), {
      success: "Next year's instance generated.",
      onError: setError,
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={handleGenerate}
        disabled={isPending}
        focusableWhenDisabled
        // Success takes this row (or the whole list) away (#1863).
        ref={keepFocusOnRemoval}
      >
        {isPending ? (
          <>
            <Spinner /> Generating…
          </>
        ) : (
          "Generate"
        )}
      </Button>
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}
