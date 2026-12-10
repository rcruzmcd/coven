"use client";

import Link from "next/link";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ReceivedItemCode } from "./donation-core";

export type DescribedItemCode = ReceivedItemCode & { description: string };

/**
 * The codes just given to received items (#1420), and the link that prints
 * their labels. Shown once a donation is recorded, and once items are added
 * to one (#1976).
 */
export function ItemCodesPanel({
  codes,
  labelsHref,
  onNavigate,
}: {
  codes: DescribedItemCode[];
  labelsHref: string | null;
  /** Runs as the print link is followed, to close the surface. */
  onNavigate?: () => void;
}) {
  if (codes.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">Item codes</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {codes.map((code) => (
          <li key={code.itemId} className="flex gap-3">
            <span className="font-mono font-semibold tracking-wider">
              {code.code}
            </span>
            <span className="min-w-0 truncate">{code.description}</span>
          </li>
        ))}
      </ul>
      {labelsHref && (
        <Button
          variant="secondary"
          className="self-start"
          nativeButton={false}
          render={<Link href={labelsHref} onClick={onNavigate} />}
        >
          <Printer /> Print{" "}
          {codes.length === 1 ? "label" : `${codes.length} labels`}
        </Button>
      )}
    </div>
  );
}
