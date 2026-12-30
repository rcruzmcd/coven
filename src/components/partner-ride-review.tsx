import {
  PartnerRideNotice,
  RideLines,
} from "@/components/partner-ride-details";
import {
  RIDE_PAYMENT_NOTE,
  ridePaymentLines,
  rideRequestFrom,
  seatsText,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";

/**
 * The ride on the review step (#2004): what will be due and how to pay it,
 * and to register first, since a payment without a booking holds no seat.
 */
export function PartnerRideReview({
  offer,
  draft,
  notice,
  besideCarpool,
}: {
  offer: RideOffer;
  draft: RideDraft;
  notice: readonly string[];
  besideCarpool: boolean;
}) {
  const request = rideRequestFrom(draft);
  const method = offer.paymentMethods.find(
    ({ key }) => key === request.paymentMethod,
  );
  if (!method || request.seats < 1) return null;

  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-medium">
        Paying for your ride: {seatsText(request.seats)} with{" "}
        {offer.companyName}
      </h3>
      <RideLines
        lines={ridePaymentLines({
          amount: request.seats * offer.pricePerSeat,
          method,
          deadline: offer.paymentDeadline,
          timeZone: offer.timeZone,
        })}
      />
      {method.instructions && (
        <p className="text-sm whitespace-pre-line">{method.instructions}</p>
      )}
      <p className="text-sm">
        Please register before you pay. We&apos;ll email you these details too.{" "}
        {RIDE_PAYMENT_NOTE}
      </p>
      <PartnerRideNotice
        paragraphs={notice}
        ride={offer}
        besideCarpool={besideCarpool}
      />
    </section>
  );
}
