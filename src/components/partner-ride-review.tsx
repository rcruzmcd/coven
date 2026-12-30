import {
  PartnerRideNotice,
  RideLines,
} from "@/components/partner-ride-details";
import {
  ridePaymentLines,
  rideRequestFrom,
  seatsText,
  type RideDraft,
  type RideOffer,
} from "@/lib/partner-ride-request";

/**
 * The ride on the review step (#2004): what will be due and how to pay it. The
 * reference code does not exist until the registration is saved, so this says
 * where it will be rather than leaving the reader to pay without one.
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
          referenceCode: null,
          deadline: offer.paymentDeadline,
          timeZone: offer.timeZone,
        })}
      />
      {method.instructions && (
        <p className="text-sm whitespace-pre-line">{method.instructions}</p>
      )}
      <p className="text-sm">
        Please register before you pay. You&apos;ll then get a reference code to
        put on the payment, here and by email.
      </p>
      <PartnerRideNotice
        paragraphs={notice}
        ride={offer}
        besideCarpool={besideCarpool}
      />
    </section>
  );
}
