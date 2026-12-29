import {
  PageHeaderSkeleton,
  TableCardSkeleton,
} from "@/components/portal/page-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The figures, then the bookings table. */
export default function EventPartnerRideLoading() {
  return (
    <>
      <Skeleton className="mb-3 h-5 w-64" />
      <PageHeaderSkeleton />
      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
      <TableCardSkeleton columns={6} rows={6} className="mt-5" />
    </>
  );
}
