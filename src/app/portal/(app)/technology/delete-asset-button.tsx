"use client";

import { useState } from "react";
import { useActionWithRefresh } from "@/hooks/use-action-with-refresh";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { deleteAssetAction } from "./actions";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toast";

export function DeleteAssetButton({
  assetId,
  assetName,
  activeGrantCount,
  variant = "icon",
  redirectTo,
}: {
  assetId: string;
  assetName: string;
  activeGrantCount: number;
  variant?: "icon" | "button";
  redirectTo?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isPending, run } = useActionWithRefresh();

  function handleDelete() {
    setError(null);
    run(() => deleteAssetAction(assetId), {
      onError: setError,
      onSuccess: () => {
        setOpen(false);
        if (redirectTo) {
          router.push(redirectTo);
        } else {
          toast.success("Asset deleted.");
        }
      },
    });
  }

  return (
    <>
      {variant === "icon" ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${assetName}`}
                onClick={() => setOpen(true)}
              />
            }
          >
            <Trash2 />
          </TooltipTrigger>
          <TooltipContent>{`Delete ${assetName}`}</TooltipContent>
        </Tooltip>
      ) : (
        <Button
          type="button"
          variant="destructive"
          onClick={() => setOpen(true)}
        >
          <Trash2 /> Delete
        </Button>
      )}

      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!isPending) setOpen(next);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &quot;{assetName}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the asset record.
              {activeGrantCount > 0
                ? ` It also removes ${activeGrantCount} active permission grant${
                    activeGrantCount === 1 ? "" : "s"
                  } recorded for it. This can't be undone.`
                : " This can't be undone."}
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
