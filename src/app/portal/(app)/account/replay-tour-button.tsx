"use client";

import { useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { resetWelcomeAction } from "../welcome/actions";

/**
 * Clears the welcome flag and refreshes, which makes the portal layout render
 * the tour open again. Dismissing the tour therefore costs nothing.
 */
export function ReplayTourButton() {
  const [error, setError] = useState<string | null>(null);
  const { isPending, startTransition, refreshThen } = useActionWithRefresh();

  function handleClick() {
    setError(null);
    startTransition(async () => {
      const result = await resetWelcomeAction();
      if ("error" in result) {
        setError(result.error);
        return;
      }
      refreshThen();
    });
  }

  return (
    <div className="space-y-3">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button
        type="button"
        variant="outline"
        onClick={handleClick}
        disabled={isPending}
        focusableWhenDisabled
      >
        {isPending ? (
          <>
            <Spinner /> Starting...
          </>
        ) : (
          "Show the tour again"
        )}
      </Button>
    </div>
  );
}
