import {
  RIDE_SEPARATE_FROM_CARPOOL,
  type RideLine,
  type RideOffer,
} from "@/lib/partner-ride-request";
import { rideWaiverNotice } from "@/lib/ride-waiver";

/** Labelled lines about a partner ride (#2004), wherever they are shown. */
export function RideLines({ lines }: { lines: readonly RideLine[] }) {
  return (
    <dl className="grid gap-x-4 text-sm sm:grid-cols-[auto_1fr] sm:gap-y-2 [&>div:last-child>dd]:mb-0">
      {lines.map(({ label, value }) => (
        <div key={label} className="contents">
          <dt className="app-muted">{label}</dt>
          <dd className="mb-2 min-w-0 break-words whitespace-pre-line sm:mb-0">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * `events.partner_ride_notice` (#2004): who is paid, and that the ride and the
 * registration are separate. Beside a carpool notice it also says the two are
 * different money, since that one says who carpool costs go to.
 */
export function PartnerRideNotice({
  paragraphs,
  ride,
  besideCarpool = false,
}: {
  paragraphs: readonly string[];
  /** Whose waiver to say is coming (#2015). */
  ride: Pick<RideOffer, "waiverSource" | "companyName">;
  besideCarpool?: boolean;
}) {
  const waiver = rideWaiverNotice(ride.waiverSource, ride.companyName);
  const written = [
    ...paragraphs.filter((paragraph) => paragraph.trim()),
    ...(waiver ? [waiver] : []),
    ...(besideCarpool ? [RIDE_SEPARATE_FROM_CARPOOL] : []),
  ];
  return written.map((paragraph, index) => (
    <p key={index} className="app-muted text-sm leading-relaxed">
      {paragraph}
    </p>
  ));
}
