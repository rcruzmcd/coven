"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { Trash2 } from "lucide-react";
import { deleteDistributionAction } from "../actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";

export function DeleteDistributionButton({
  movementId,
  itemDescription,
}: {
  movementId: string;
  itemDescription: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  function handleDelete() {
    setError(null);
    run(() => deleteDistributionAction(movementId), {
      onError: setError,
      onSuccess: () => {
        setOpen(false);
        router.push("/portal/inventory/distribution");
        toast.success("Distribution deleted.");
      },
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="destructive"
        onClick={() => setOpen(true)}
        aria-label="Delete distribution"
      >
        <Trash2 /> Delete
      </Button>

      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!isPending) setOpen(next);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this distribution?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the distribution record for &quot;
              {itemDescription}&quot; from the item&apos;s movement history. It
              does not change the item&apos;s current status. This can&apos;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={handleDelete}
              disabled={isPending}
            >
              {isPending ? (
                <>
                  <Spinner /> Deleting...
                </>
              ) : (
                "Delete"
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
