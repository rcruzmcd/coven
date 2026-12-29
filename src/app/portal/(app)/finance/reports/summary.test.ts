import { describe, expect, test } from "bun:test";
import {
  computeFinanceSummary,
  GIVEAWAY_TICKETS_SOURCE,
  PARTNER_RIDE_SOURCE,
  toFinanceReportData,
  NO_EVENT_LABEL,
  summarizeByEvent,
  summarizeRevenueBySource,
  summarizeSpendByStatus,
  sumSpendWithStatus,
  toNumber,
  type FinanceReportData,
  type MonetaryDonationReportRow,
  type RevenueReportRow,
  type SaleReportRow,
  type SpendReportRow,
} from "./summary";

const SOLD_AT = "2026-03-15T18:00:00Z";

// numeric(10,2) columns come back from PostgREST as strings, so every helper
// has to cope with both shapes.
describe("toNumber", () => {
  test("coerces numeric strings", () => {
    expect(toNumber("214.50")).toBe(214.5);
  });

  test("returns 0 for null and undefined", () => {
    expect(toNumber(null)).toBe(0);
    expect(toNumber(undefined)).toBe(0);
  });

  test("returns 0 for non-numeric strings", () => {
    expect(toNumber("abc")).toBe(0);
  });
});

describe("summarizeRevenueBySource", () => {
  const revenue: RevenueReportRow[] = [
    { source: "ticket_sales", amount: 100, event_id: "e1", event_name: "Jam" },
    { source: "ticket_sales", amount: "50", event_id: null, event_name: null },
    { source: "grants", amount: 500, event_id: null, event_name: null },
    { source: "  ", amount: 10, event_id: null, event_name: null },
  ];

  test("sums and counts per source, highest total first", () => {
    expect(summarizeRevenueBySource(revenue)).toEqual([
      { source: "grants", count: 1, total: 500 },
      { source: "ticket_sales", count: 2, total: 150 },
      { source: "other", count: 1, total: 10 },
    ]);
  });

  test("returns nothing for an empty period", () => {
    expect(summarizeRevenueBySource([])).toEqual([]);
  });

  // #909: merchandise is sold at the register, but rows typed in before it
  // existed still carry `source = 'merchandise'`. The reader gets one line
  // for both, or the same product appears twice under different names.
  test("folds register sales into the merchandise bucket", () => {
    const sales: SaleReportRow[] = [
      { amount: 30, sold_at: SOLD_AT, event_id: null, event_name: null },
      { amount: "12.50", sold_at: SOLD_AT, event_id: "e1", event_name: "Jam" },
    ];
    const legacy: RevenueReportRow[] = [
      { source: "merchandise", amount: 7.5, event_id: null, event_name: null },
    ];
    expect(summarizeRevenueBySource(legacy, sales)).toEqual([
      { source: "merchandise", count: 3, total: 50 },
    ]);
  });

  test("gives sales a merchandise row of their own when no legacy row exists", () => {
    const sales: SaleReportRow[] = [
      { amount: 30, sold_at: SOLD_AT, event_id: null, event_name: null },
    ];
    expect(summarizeRevenueBySource(revenue, sales)).toEqual([
      { source: "grants", count: 1, total: 500 },
      { source: "ticket_sales", count: 2, total: 150 },
      { source: "merchandise", count: 1, total: 30 },
      { source: "other", count: 1, total: 10 },
    ]);
  });

  test("is unchanged when no sales are passed", () => {
    expect(summarizeRevenueBySource(revenue, [])).toEqual(
      summarizeRevenueBySource(revenue),
    );
  });
});

describe("summarizeSpendByStatus", () => {
  const spend: SpendReportRow[] = [
    { status: "paid", amount: 40, event_id: null, event_name: null },
    { status: "paid", amount: "60", event_id: null, event_name: null },
    { status: "submitted", amount: 25, event_id: null, event_name: null },
  ];

  test("keeps every workflow status, including the ones with no rows", () => {
    expect(summarizeSpendByStatus(spend)).toEqual([
      { status: "submitted", count: 1, total: 25 },
      { status: "approved", count: 0, total: 0 },
      { status: "rejected", count: 0, total: 0 },
      { status: "paid", count: 2, total: 100 },
    ]);
  });
});

describe("sumSpendWithStatus", () => {
  test("only totals rows in the given status", () => {
    const spend: SpendReportRow[] = [
      { status: "paid", amount: 10, event_id: null, event_name: null },
      { status: "rejected", amount: 999, event_id: null, event_name: null },
    ];
    expect(sumSpendWithStatus(spend, "paid")).toBe(10);
  });
});

describe("summarizeByEvent", () => {
  const revenue: RevenueReportRow[] = [
    { source: "ticket_sales", amount: 300, event_id: "e1", event_name: "Jam" },
    { source: "merchandise", amount: 20, event_id: null, event_name: null },
  ];
  const spend: SpendReportRow[] = [
    { status: "paid", amount: 100, event_id: "e1", event_name: "Jam" },
    // Not paid yet, so it must not move any event's net.
    { status: "approved", amount: 5000, event_id: "e1", event_name: "Jam" },
    { status: "paid", amount: 75, event_id: "e2", event_name: "Cleanup" },
  ];

  test("nets paid spend against income per event", () => {
    expect(summarizeByEvent(revenue, spend)).toEqual([
      {
        eventId: "e1",
        eventName: "Jam",
        income: 300,
        paidSpend: 100,
        net: 200,
      },
      {
        eventId: null,
        eventName: NO_EVENT_LABEL,
        income: 20,
        paidSpend: 0,
        net: 20,
      },
      {
        eventId: "e2",
        eventName: "Cleanup",
        income: 0,
        paidSpend: 75,
        net: -75,
      },
    ]);
  });

  test("adds event-linked monetary donations to that event's income", () => {
    const donations: MonetaryDonationReportRow[] = [
      { amount: 50, event_id: "e1", event_name: "Jam", donor_name: "Jamie" },
      { amount: "25", event_id: null, event_name: null, donor_name: null },
    ];
    const byEvent = summarizeByEvent(revenue, spend, donations);
    expect(byEvent.find((row) => row.eventId === "e1")).toEqual({
      eventId: "e1",
      eventName: "Jam",
      income: 350,
      paidSpend: 100,
      net: 250,
    });
    expect(byEvent.find((row) => row.eventId === null)).toEqual({
      eventId: null,
      eventName: NO_EVENT_LABEL,
      income: 45,
      paidSpend: 0,
      net: 45,
    });
  });

  test("adds event-linked sales to that event's income", () => {
    const sales: SaleReportRow[] = [
      { amount: 60, sold_at: SOLD_AT, event_id: "e1", event_name: "Jam" },
      { amount: "15", sold_at: SOLD_AT, event_id: null, event_name: null },
    ];
    const byEvent = summarizeByEvent(revenue, spend, [], sales);
    expect(byEvent.find((row) => row.eventId === "e1")).toEqual({
      eventId: "e1",
      eventName: "Jam",
      income: 360,
      paidSpend: 100,
      net: 260,
    });
    expect(byEvent.find((row) => row.eventId === null)).toEqual({
      eventId: null,
      eventName: NO_EVENT_LABEL,
      income: 35,
      paidSpend: 0,
      net: 35,
    });
  });

  test("groups every unassigned row under a single 'No event' entry", () => {
    const unassigned = summarizeByEvent(
      [{ source: "grants", amount: 10, event_id: null, event_name: null }],
      [{ status: "paid", amount: 4, event_id: null, event_name: null }],
    );
    expect(unassigned).toEqual([
      {
        eventId: null,
        eventName: NO_EVENT_LABEL,
        income: 10,
        paidSpend: 4,
        net: 6,
      },
    ]);
  });
});

describe("computeFinanceSummary", () => {
  const data: FinanceReportData = {
    revenue: [
      { source: "ticket_sales", amount: 800, event_id: null, event_name: null },
      { source: "grants", amount: "200", event_id: null, event_name: null },
    ],
    expenses: [
      { status: "paid", amount: 150, event_id: null, event_name: null },
      { status: "approved", amount: 60, event_id: null, event_name: null },
      { status: "submitted", amount: 30, event_id: null, event_name: null },
      { status: "rejected", amount: 9999, event_id: null, event_name: null },
    ],
    reimbursements: [
      { status: "paid", amount: "50", event_id: null, event_name: null },
      { status: "submitted", amount: 20, event_id: null, event_name: null },
    ],
    in_kind_items: [
      { face_value: 40 },
      { face_value: "60" },
      { face_value: null },
    ],
    monetary_donations: [
      { amount: 100, event_id: null, event_name: null, donor_name: "Jamie" },
      { amount: "25", event_id: null, event_name: null, donor_name: null },
    ],
    // `amount` arrives already net of tax (20260913030000); `tax` is what was
    // collected on top of it, as numeric-as-string where PostgREST would.
    sales: [
      {
        amount: 120,
        tax: 9.9,
        sold_at: SOLD_AT,
        event_id: null,
        event_name: null,
      },
      {
        amount: "80",
        tax: "6.60",
        sold_at: SOLD_AT,
        event_id: "e1",
        event_name: "Jam",
      },
    ],
    giveaway_ticket_sales: [],
    partner_ride: [],
  };

  test("nets cash income and monetary donations against paid spend", () => {
    const summary = computeFinanceSummary(data);
    // 1000 of event revenue plus 200 of completed sales.
    expect(summary.income).toBe(1200);
    expect(summary.cashDonations).toBe(125);
    expect(summary.cashDonationCount).toBe(2);
    expect(summary.paidSpend).toBe(200);
    expect(summary.net).toBe(1125);
  });

  test("reports merchandise sales separately as well as inside income", () => {
    const summary = computeFinanceSummary(data);
    expect(summary.salesTotal).toBe(200);
    expect(summary.salesCount).toBe(2);
    expect(summary.income).toBe(1000 + summary.salesTotal);
  });

  // #997: collected tax is the state's money. It is reported so the treasurer
  // knows what to remit, and it reaches neither Income nor Net.
  test("reports sales tax separately and keeps it out of income", () => {
    const summary = computeFinanceSummary(data);
    expect(summary.salesTaxTotal).toBe(16.5);
    expect(summary.salesTotal).toBe(200);
    expect(summary.income).toBe(1200);
    expect(summary.net).toBe(1125);
  });

  test("a row with no tax field counts as untaxed", () => {
    const summary = computeFinanceSummary({
      ...data,
      sales: [
        { amount: 50, sold_at: SOLD_AT, event_id: null, event_name: null },
      ],
    });
    expect(summary.salesTaxTotal).toBe(0);
    expect(summary.salesTotal).toBe(50);
  });

  test("leaves income on event revenue alone when nothing was sold", () => {
    const summary = computeFinanceSummary({ ...data, sales: [] });
    expect(summary.salesTotal).toBe(0);
    expect(summary.salesCount).toBe(0);
    expect(summary.income).toBe(1000);
  });

  test("reports approved-but-unpaid and pending spend separately", () => {
    const summary = computeFinanceSummary(data);
    expect(summary.approvedUnpaidSpend).toBe(60);
    expect(summary.pendingSpend).toBe(50);
  });

  test("keeps in-kind face value out of the cash net", () => {
    const summary = computeFinanceSummary(data);
    expect(summary.inKindValue).toBe(100);
    expect(summary.inKindItemCount).toBe(3);
    expect(summary.net).toBe(
      summary.income + summary.cashDonations - summary.paidSpend,
    );
  });

  test("rejected spend never reduces the net", () => {
    expect(computeFinanceSummary(data).net).toBe(1125);
  });

  test("zeroes out on an empty period", () => {
    expect(
      computeFinanceSummary({
        revenue: [],
        expenses: [],
        reimbursements: [],
        in_kind_items: [],
        monetary_donations: [],
        sales: [],
        giveaway_ticket_sales: [],
        partner_ride: [],
      }),
    ).toEqual({
      income: 0,
      salesTotal: 0,
      salesCount: 0,
      salesTaxTotal: 0,
      giveawayTicketTotal: 0,
      giveawayTicketSaleCount: 0,
      partnerRideTotal: 0,
      cashDonations: 0,
      cashDonationCount: 0,
      paidSpend: 0,
      net: 0,
      approvedUnpaidSpend: 0,
      pendingSpend: 0,
      inKindValue: 0,
      inKindItemCount: 0,
    });
  });
});

// #1576: raffle ticket money joins income everywhere the rollup is read, so an
// event's net on its Report card and on this page agree.
describe("giveaway ticket sales", () => {
  const tickets = [
    { amount: 30, event_id: "e1", event_name: "Jam" },
    { amount: "20", event_id: "e1", event_name: "Jam" },
  ];

  test("count as income and are reported on their own", () => {
    const summary = computeFinanceSummary({
      revenue: [],
      expenses: [],
      reimbursements: [],
      in_kind_items: [],
      monetary_donations: [],
      sales: [],
      giveaway_ticket_sales: tickets,
      partner_ride: [],
    });
    expect(summary.giveawayTicketTotal).toBe(50);
    expect(summary.giveawayTicketSaleCount).toBe(2);
    expect(summary.income).toBe(50);
    expect(summary.net).toBe(50);
  });

  test("get a source row of their own", () => {
    expect(summarizeRevenueBySource([], [], tickets)).toEqual([
      { source: GIVEAWAY_TICKETS_SOURCE, count: 2, total: 50 },
    ]);
  });

  test("reach the event's income in the per-event rollup", () => {
    expect(summarizeByEvent([], [], [], [], tickets)).toEqual([
      { eventId: "e1", eventName: "Jam", income: 50, paidSpend: 0, net: 50 },
    ]);
  });
});

// #2006: a refund is its own negative row, so it comes off the day it is made.
describe("partner ride payments", () => {
  const paid = { amount: "90", event_id: "e1", event_name: "Jam" };
  const refund = { ...paid, amount: "-90" };

  test("count as income under a source and an event of their own", () => {
    const summary = computeFinanceSummary(
      toFinanceReportData({ partner_ride: [paid] }),
    );
    expect(summary.partnerRideTotal).toBe(90);
    expect(summary.income).toBe(90);
    expect(summary.net).toBe(90);
    expect(summarizeRevenueBySource([], [], [], [paid])).toEqual([
      { source: PARTNER_RIDE_SOURCE, count: 1, total: 90 },
    ]);
    expect(summarizeByEvent([], [], [], [], [], [paid])[0].income).toBe(90);
  });

  test("net to nothing once refunded, and below it in a later period", () => {
    const net = (rows: object[]) =>
      computeFinanceSummary(toFinanceReportData({ partner_ride: rows })).net;
    expect(net([paid, refund])).toBe(0);
    expect(net([refund])).toBe(-90);
  });
});
