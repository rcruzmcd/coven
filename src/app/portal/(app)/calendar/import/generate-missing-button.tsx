"use client";

import { useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { generateMissingCalendarSeriesInstancesAction } from "../recurrence-actions";
import { Spinner } from "@/components/ui/spinner";
import { keepFocusOnRemoval } from "@/lib/focus-on-removal";

export function GenerateMissingButton({ targetYear }: { targetYear: number }) {
  const { isPending, runWithToast } = useActionWithRefresh();
  const [error, setError] = useState<string | null>(null);

  function handleGenerateAll() {
    setError(null);
    runWithToast(
      () => generateMissingCalendarSeriesInstancesAction(targetYear),
      {
        success: ({ generatedCount: count }) => {
          if (count === undefined)
            return `Missing ${targetYear} items generated.`;
          return count === 0
            ? `Nothing to generate — ${targetYear} is already complete.`
            : `${count} item${count === 1 ? "" : "s"} generated for ${targetYear}.`;
        },
        onError: setError,
      },
    );
  }

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        type="button"
        onClick={handleGenerateAll}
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
          `Generate all for ${targetYear}`
        )}
      </Button>
      {error && (
        <Alert variant="destructive" className="max-w-sm">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}
