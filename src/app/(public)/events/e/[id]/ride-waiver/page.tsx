import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { EventWaiver } from "@/app/(public)/events/event-waiver";
import { loadEventWaiver } from "@/app/(public)/events/event-waiver-data";
import { PageShell } from "@/components/page-shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { getClientIp } from "@/lib/get-client-ip";
import {
  hashConfirmationToken,
  isConfirmationToken,
} from "@/lib/notifications/notification-email-token";
import {
  RIDE_WAIVER_ERROR_MESSAGES,
  toRideWaiverLink,
  type RideWaiverLink,
} from "@/lib/ride-waiver";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { RideWaiverForm } from "./ride-waiver-form";

export const metadata: Metadata = {
  title: "Ride waiver",
  // The answers page's reasons (#1502): the URL carries a rider's token.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * One rider's link to the organization's waiver (#2015). It names the event,
 * the ride company and that rider, and nobody else on the booking.
 */
export default async function RideWaiverPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ t?: string | string[] }>;
}) {
  const [{ id }, { t }] = await Promise.all([params, searchParams]);
  const token = typeof t === "string" ? t : "";
  const supabase = await createSupabaseServerClient();
  const lookup = await lookUp(supabase, token, id);
  if ("error" in lookup) return <Refused>{lookup.error}</Refused>;

  const { link } = lookup;
  if (link.acceptedAt) {
    return (
      <Shell heading="Waiver accepted">
        <p role="status">
          Thank you. The waiver for {link.riderName} is accepted for the{" "}
          {link.companyName} ride to {link.eventName}. There&apos;s nothing else
          to do here.
        </p>
        <p>
          <Link
            href={`/waiver?version=${link.version}`}
            className="underline underline-offset-4"
          >
            Read the version that was accepted
          </Link>
        </p>
      </Shell>
    );
  }

  const waiver = await loadEventWaiver(supabase);
  if (!waiver) {
    return <Refused>{RIDE_WAIVER_ERROR_MESSAGES.WAIVER_UNAVAILABLE}</Refused>;
  }

  return (
    <Shell heading={link.eventName}>
      <p>
        {link.riderName}&apos;s seat on the {link.companyName} ride is
        confirmed. Please read and accept this waiver before the trip. This link
        is only for {link.riderName}
        {link.minorsAllowed
          ? ", or their parent or legal guardian if they're under 18"
          : ""}
        .
      </p>
      <RideWaiverForm
        token={token}
        riderName={link.riderName}
        minorsAllowed={link.minorsAllowed}
        title={waiver.content.title}
        version={waiver.version}
      >
        <EventWaiver
          doc={waiver.content}
          version={waiver.version}
          headingId="ride-waiver-heading"
        />
      </RideWaiverForm>
    </Shell>
  );
}

async function lookUp(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  token: string,
  eventId: string,
): Promise<{ link: RideWaiverLink } | { error: string }> {
  const invalid = { error: RIDE_WAIVER_ERROR_MESSAGES.LINK_INVALID };
  if (!isConfirmationToken(token)) return invalid;
  const { data, error } = await supabase.rpc("ride_waiver_by_token", {
    p_token_hash: hashConfirmationToken(token),
    p_ip_address: await getClientIp(),
  });
  if (error) {
    return error.message === "RATE_LIMITED"
      ? { error: RIDE_WAIVER_ERROR_MESSAGES.RATE_LIMITED }
      : invalid;
  }
  const link = toRideWaiverLink(data);
  return link && link.eventId === eventId ? { link } : invalid;
}

function Refused({ children }: { children: ReactNode }) {
  return (
    <Shell heading="This waiver can't be opened">
      <Alert>
        <AlertDescription>{children}</AlertDescription>
      </Alert>
    </Shell>
  );
}

function Shell({
  heading,
  children,
}: {
  heading: string;
  children: ReactNode;
}) {
  return (
    <PageShell>
      <div className="w-fit">
        <div className="rainbow-accent w-full" />
        <h1 className="brand-display mt-4 text-4xl font-semibold tracking-brand sm:text-5xl">
          {heading}
        </h1>
      </div>
      <div className="mt-6 flex max-w-xl flex-col gap-6">{children}</div>
    </PageShell>
  );
}
