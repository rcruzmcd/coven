// The figures at the top of an event card (#1586). Each summary is computed
// from every row the card loaded -- not the preview it shows -- through the
// Results card's definitions (event-report-metrics.ts, and impact-metrics.ts
// for distributions, which are Outcomes' people served since #1588), so a
// card and the Results card never disagree about the same figure.

import {
  CASH_DONATIONS_STREAM,
  CASH_SPONSORSHIPS_STREAM,
  computeEventGoods,
  computeEventMoney,
  computeEventSponsors,
  computeEventTeam,
  SPONSOR_SUPPORT_TYPES,
  type EventReportMoneyRows,
} from "@/lib/portal/event-report-metrics";
import { computePeopleServed } from "@/lib/portal/impact-metrics";
import { formatCurrency, formatNumber } from "@/lib/format";
import { formatEventGivingEndsOn } from "@/lib/event-giving";
import { CardSummary, Figure } from "./summary-figures";

type Amount = number | string | null;

const NO_MONEY: EventReportMoneyRows = {
  budget_amount: null,
  sales: [],
  revenue: [],
  giveaway_ticket_sales: [],
  monetary_donations: [],
  expenses: [],
  reimbursements: [],
};

const SUPPORT_TYPE_LABELS: Record<string, string> = {
  cash: "cash",
  in_kind: "in kind",
  both: "cash and in kind",
  other: "other",
};

function plural(count: number, one: string, many = `${one}s`) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

export function VolunteersSummary({
  volunteers,
  shifts,
  hours,
}: {
  volunteers: { person_id: string; shift_id: string | null }[];
  shifts: { id: string; target_headcount: number | null }[];
  hours: { person_id: string; hours: Amount }[];
}) {
  const team = computeEventTeam({
    volunteers,
    shifts,
    volunteer_hours: hours,
    staff: [],
  });
  if (team.volunteers === 0 && team.shifts === 0 && team.volunteerHours === 0)
    return null;

  return (
    <CardSummary label="Volunteers summary">
      <Figure label="Volunteers" value={formatNumber(team.volunteers)} />
      {team.shiftsWithTarget > 0 && (
        <Figure
          label="Shift slots filled"
          value={`${formatNumber(team.shiftSlotsFilled)} of ${formatNumber(team.targetHeadcount)}`}
          caption={`${formatNumber(team.shiftsFilled)} of ${plural(team.shiftsWithTarget, "shift")} fully staffed`}
        />
      )}
      <Figure label="Hours logged" value={formatNumber(team.volunteerHours)} />
      {team.shifts > 0 && (
        <Figure
          label="Not on a shift"
          value={formatNumber(team.withoutShift)}
        />
      )}
    </CardSummary>
  );
}

export function SponsorsSummary({
  sponsors,
}: {
  sponsors: {
    support_type: string;
    contribution_value: Amount;
    follow_up_status: string;
  }[];
}) {
  if (sponsors.length === 0) return null;
  const summary = computeEventSponsors(sponsors);
  const byType = SPONSOR_SUPPORT_TYPES.filter(
    (type) => summary.bySupportType[type] > 0,
  )
    .map(
      (type) =>
        `${formatNumber(summary.bySupportType[type])} ${SUPPORT_TYPE_LABELS[type]}`,
    )
    .join(", ");

  return (
    <CardSummary label="Sponsors summary">
      <Figure
        label="Sponsors"
        value={formatNumber(summary.count)}
        caption={byType}
      />
      <Figure
        label="Contributed"
        value={formatCurrency(summary.totalContributed)}
        caption="Stated contribution value"
      />
      <Figure
        label="Follow-up outstanding"
        value={formatNumber(summary.followUpOutstanding)}
        caption="Thank-you or follow-up not marked done"
      />
    </CardSummary>
  );
}

export function InKindDonationsSummary({
  items,
}: {
  items: {
    face_value: Amount;
    sponsor_id: string | null;
    donor_id: string | null;
  }[];
}) {
  if (items.length === 0) return null;
  const goods = computeEventGoods({ in_kind_items: items, prizes: [] });
  const donors = new Set(
    items
      .filter((item) => !item.sponsor_id && item.donor_id)
      .map((item) => item.donor_id),
  ).size;

  return (
    <CardSummary label="Donations summary">
      <Figure
        label="Items received"
        value={formatNumber(goods.inKindReceived.count)}
        caption={plural(donors, "donor")}
      />
      <Figure
        label="Face value"
        value={formatCurrency(goods.inKindReceived.value)}
      />
      {goods.sponsorInKind.count > 0 && (
        <Figure
          label="From sponsors"
          value={plural(goods.sponsorInKind.count, "item")}
          caption={`${formatCurrency(goods.sponsorInKind.value)} face value, counted under Sponsors`}
        />
      )}
    </CardSummary>
  );
}

/**
 * Raised against the event's giving goal (#1955). The sentence carries the
 * whole figure, so the bar is decoration and hidden from assistive technology,
 * as the registrants page's meter is: never colour or length alone.
 */
function GoalFigure({
  raised,
  goal,
  endsOn,
}: {
  raised: number;
  goal: number;
  endsOn: string | null;
}) {
  const percent = Math.round((raised / goal) * 100);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border p-3">
      <dt className="app-muted text-xs font-medium">Toward goal</dt>
      <dd className="text-lg font-semibold tabular-nums">
        {formatCurrency(raised)} of {formatCurrency(goal)} ({percent}%)
      </dd>
      <dd aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full bg-primary"
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </dd>
      {endsOn && (
        <dd className="app-muted text-xs">
          Ends {formatEventGivingEndsOn(endsOn)}
        </dd>
      )}
    </div>
  );
}

export function CashDonationsSummary({
  gifts,
  goal = null,
  endsOn = null,
}: {
  gifts: { amount: Amount; sponsor_id: string | null }[];
  /** The event's giving goal (#1955); with one, the card shows even at $0. */
  goal?: number | null;
  endsOn?: string | null;
}) {
  const hasGoal = goal !== null && Number.isFinite(goal) && goal > 0;
  if (gifts.length === 0 && !hasGoal) return null;
  const money = computeEventMoney({ ...NO_MONEY, monetary_donations: gifts });
  const stream = (key: string) =>
    money.incomeStreams.find((row) => row.key === key);
  const donations = stream(CASH_DONATIONS_STREAM);
  const sponsorships = stream(CASH_SPONSORSHIPS_STREAM);

  return (
    <CardSummary label="Cash donations summary">
      <Figure
        label="Cash donations"
        value={formatCurrency(donations?.total ?? 0)}
        caption={plural(donations?.count ?? 0, "gift")}
      />
      {hasGoal && (
        // "Raised" is the Cash donations figure above: what the organization
        // received, sponsorships excluded. Never the provider's own total.
        <GoalFigure
          raised={donations?.total ?? 0}
          goal={goal}
          endsOn={endsOn}
        />
      )}
      {sponsorships && (
        <Figure
          label="Cash sponsorships"
          value={formatCurrency(sponsorships.total)}
          caption={`${plural(sponsorships.count, "gift")}, counted under Sponsors`}
        />
      )}
    </CardSummary>
  );
}

export function DistributionsSummary({
  distributions,
}: {
  distributions: {
    quantity: number;
    recipient_person_id: string | null;
    inventory_item_id: string;
    face_value: Amount;
  }[];
}) {
  if (distributions.length === 0) return null;
  const served = computePeopleServed(
    distributions.map((row) => ({ ...row, event_id: null })),
  );
  const items = new Set(distributions.map((row) => row.inventory_item_id));

  return (
    <CardSummary label="Distributions summary">
      <Figure
        label="Distributed"
        value={formatNumber(served.distributed)}
        caption={plural(items.size, "inventory item")}
      />
      <Figure label="Recipients" value={formatNumber(served.recipients)} />
      <Figure
        label="Value given out"
        value={formatCurrency(served.value)}
        caption="Face value"
      />
    </CardSummary>
  );
}

export function ExpensesSummary({
  expenses,
  budget,
}: {
  expenses: { status: string; amount: Amount }[];
  budget: Amount;
}) {
  if (expenses.length === 0) return null;
  const money = computeEventMoney({
    ...NO_MONEY,
    budget_amount: budget,
    expenses,
  });

  return (
    <CardSummary label="Expenses summary">
      <Figure label="Paid" value={formatCurrency(money.paidSpend)} />
      <Figure
        label="Approved"
        value={formatCurrency(money.committedSpend)}
        caption="Not yet paid"
      />
      <Figure
        label="Awaiting approval"
        value={formatCurrency(money.pendingSpend)}
      />
      {money.budget !== null && (
        <Figure
          label="Budget remaining"
          value={formatCurrency(money.budgetRemaining)}
          caption={`Of ${formatCurrency(money.budget)}, after paid and approved expenses`}
        />
      )}
    </CardSummary>
  );
}
