import { describe, expect, test } from "bun:test";
import {
  CASH_DONATIONS_STREAM,
  CASH_SPONSORSHIPS_STREAM,
  computeEventGoods,
  computeEventMoney,
  computeEventOperations,
  computeEventReport,
  computeEventSponsors,
  computeEventTeam,
  eventReportDrift,
  eventReportFigures,
  goodsHasData,
  moneyHasData,
  teamHasData,
  type EventReportMoneyRows,
} from "./event-report-metrics";
import {
  GIVEAWAY_TICKETS_SOURCE,
  MERCHANDISE_SOURCE,
  PARTNER_RIDE_SOURCE,
  summarizeByEvent,
} from "@/app/portal/(app)/finance/reports/summary";

const EMPTY_MONEY: EventReportMoneyRows = {
  budget_amount: null,
  sales: [],
  revenue: [],
  giveaway_ticket_sales: [],
  monetary_donations: [],
  expenses: [],
  reimbursements: [],
};

describe("computeEventMoney", () => {
  // numeric(10,2) arrives from PostgREST as a string.
  const rows: EventReportMoneyRows = {
    budget_amount: "500",
    sales: [{ amount: "100", tax: "8.25" }],
    revenue: [{ source: "ticket_sales", amount: 200 }],
    giveaway_ticket_sales: [{ amount: 40, quantity: 8 }],
    monetary_donations: [
      { amount: 50, sponsor_id: null },
      { amount: "250", sponsor_id: "sponsor-1" },
    ],
    expenses: [
      { status: "paid", amount: 120 },
      { status: "approved", amount: 60 },
      { status: "submitted", amount: 30 },
      { status: "rejected", amount: 999 },
    ],
    reimbursements: [{ status: "paid", amount: "30" }],
  };

  test("nets income against paid spend only", () => {
    const money = computeEventMoney(rows);
    expect(money.income).toBe(100 + 200 + 40 + 50 + 250);
    expect(money.paidSpend).toBe(150);
    expect(money.net).toBe(640 - 150);
  });

  test("reports approved-but-unpaid spend as committed, outside the net", () => {
    const money = computeEventMoney(rows);
    expect(money.committedSpend).toBe(60);
    expect(money.pendingSpend).toBe(30);
    expect(money.budget).toBe(500);
    expect(money.budgetRemaining).toBe(500 - 150 - 60);
  });

  test("agrees with the Finance per-event rollup", () => {
    const tag = { event_id: "e1", event_name: "Jam" };
    const [finance] = summarizeByEvent(
      rows.revenue.map((row) => ({ ...tag, ...row })),
      [...rows.expenses, ...rows.reimbursements].map((row) => ({
        ...tag,
        ...row,
      })),
      rows.monetary_donations.map((row) => ({
        ...tag,
        amount: row.amount,
        donor_name: null,
      })),
      rows.sales.map((row) => ({ ...tag, ...row, sold_at: "" })),
      rows.giveaway_ticket_sales.map((row) => ({ ...tag, amount: row.amount })),
    );
    const money = computeEventMoney(rows);
    expect(money.income).toBe(finance.income);
    expect(money.net).toBe(finance.net);
  });

  test("counts a sponsorship's mirrored cash once, under sponsorship", () => {
    const streams = Object.fromEntries(
      computeEventMoney(rows).incomeStreams.map((s) => [s.key, s.total]),
    );
    expect(streams[CASH_DONATIONS_STREAM]).toBe(50);
    expect(streams[CASH_SPONSORSHIPS_STREAM]).toBe(250);
    expect(streams[MERCHANDISE_SOURCE]).toBe(100);
    expect(streams[GIVEAWAY_TICKETS_SOURCE]).toBe(40);
    const streamTotal = computeEventMoney(rows).incomeStreams.reduce(
      (total, stream) => total + stream.total,
      0,
    );
    expect(streamTotal).toBe(computeEventMoney(rows).income);
  });

  test("counts partner ride payments, less refunds, as a stream", () => {
    const money = computeEventMoney({
      ...EMPTY_MONEY,
      partner_ride: [{ amount: "90" }, { amount: "45" }, { amount: "-45" }],
    });
    expect(money.income).toBe(90);
    expect(money.incomeStreams).toEqual([
      { key: PARTNER_RIDE_SOURCE, count: 3, total: 90 },
    ]);
  });

  test("keeps sales tax out of income", () => {
    expect(computeEventMoney(rows).salesTax).toBe(8.25);
  });

  test("an event with nothing recorded has no data", () => {
    const money = computeEventMoney(EMPTY_MONEY);
    expect(money.incomeStreams).toEqual([]);
    expect(money.budgetRemaining).toBeNull();
    expect(moneyHasData(money)).toBe(false);
    expect(moneyHasData(computeEventMoney(rows))).toBe(true);
  });
});

describe("computeEventGoods", () => {
  const goods = computeEventGoods({
    in_kind_items: [
      { face_value: 20, sponsor_id: null },
      { face_value: "30", sponsor_id: null },
      { face_value: 400, sponsor_id: "sponsor-1" },
    ],
    prizes: [
      { estimated_value: 100, awarded: true },
      { estimated_value: 50, awarded: false },
    ],
  });

  test("counts sponsor in-kind items once, under sponsorship", () => {
    expect(goods.inKindReceived).toEqual({ count: 2, value: 50 });
    expect(goods.sponsorInKind).toEqual({ count: 1, value: 400 });
  });

  test("reports prizes awarded", () => {
    expect(goods.prizes).toEqual({ count: 2, awarded: 1, awardedValue: 100 });
    expect(goodsHasData(goods)).toBe(true);
  });
});

describe("computeEventSponsors", () => {
  test("counts by support type and outstanding follow-up", () => {
    expect(
      computeEventSponsors([
        {
          support_type: "cash",
          contribution_value: "250",
          follow_up_status: "done",
        },
        {
          support_type: "in_kind",
          contribution_value: 400,
          follow_up_status: "in_progress",
        },
        {
          support_type: "in_kind",
          contribution_value: null,
          follow_up_status: "not_started",
        },
      ]),
    ).toEqual({
      count: 3,
      bySupportType: { cash: 1, in_kind: 2, both: 0, other: 0 },
      totalContributed: 650,
      followUpOutstanding: 2,
    });
  });
});

describe("computeEventTeam", () => {
  test("measures shifts against their target headcount", () => {
    const team = computeEventTeam({
      volunteers: [
        { person_id: "v1", shift_id: "s1" },
        { person_id: "v2", shift_id: "s1" },
        { person_id: "v3", shift_id: "s1" },
        { person_id: "v4", shift_id: "s2" },
        { person_id: "v5", shift_id: null },
      ],
      shifts: [
        { id: "s1", target_headcount: 2 },
        { id: "s2", target_headcount: 3 },
        { id: "s3", target_headcount: null },
      ],
      volunteer_hours: [
        { person_id: "v1", hours: "2.5" },
        { person_id: "v2", hours: 4 },
      ],
      staff: [{ person_id: "st1" }],
    });
    expect(team).toEqual({
      volunteers: 5,
      withoutShift: 1,
      staff: 1,
      shifts: 3,
      shiftsFilled: 1,
      shiftsWithTarget: 2,
      // s1 is capped at its target of 2; s2 has 1 of 3.
      shiftSlotsFilled: 3,
      targetHeadcount: 5,
      volunteerHours: 6.5,
    });
    expect(teamHasData(team)).toBe(true);
  });
});

describe("computeEventOperations", () => {
  test("counts incidents by severity", () => {
    expect(
      computeEventOperations({
        incidents: [{ severity: "minor" }, { severity: "serious" }],
      }),
    ).toEqual({
      incidents: 2,
      bySeverity: { minor: 1, moderate: 0, serious: 1 },
    });
  });
});

describe("computeEventReport", () => {
  test("leaves a section the caller may not see null", () => {
    expect(
      computeEventReport({
        money: EMPTY_MONEY,
        goods: null,
        sponsors: null,
        team: null,
        operations: null,
      }),
    ).toMatchObject({
      goods: null,
      sponsors: null,
      team: null,
      operations: null,
    });
  });
});

describe("eventReportDrift", () => {
  const atSubmission = computeEventReport({
    money: {
      ...EMPTY_MONEY,
      revenue: [{ source: "ticket_sales", amount: "200.10" }],
      expenses: [{ status: "paid", amount: 50 }],
    },
    goods: null,
    sponsors: null,
    team: null,
    operations: { incidents: [{ severity: "minor" }] },
  });

  test("keys every figure by section and path, lists by key or status", () => {
    const figures = eventReportFigures(atSubmission);
    expect(figures.get("money.net")).toBeCloseTo(150.1);
    expect(figures.get("money.incomeStreams.ticket_sales.total")).toBe(200.1);
    expect(figures.get("money.expensesByStatus.paid.total")).toBe(50);
    expect(figures.get("operations.bySeverity.minor")).toBe(1);
    expect([...figures.keys()].some((key) => key.startsWith("goods."))).toBe(
      false,
    );
  });

  test("an unchanged report has no drift", () => {
    expect(eventReportDrift(atSubmission, atSubmission).size).toBe(0);
  });

  test("a late paid expense and a voided sale show as drift", () => {
    const now = computeEventReport({
      money: {
        ...EMPTY_MONEY,
        revenue: [{ source: "ticket_sales", amount: "200.10" }],
        expenses: [
          { status: "paid", amount: 50 },
          { status: "paid", amount: 60 },
        ],
      },
      goods: null,
      sponsors: null,
      team: null,
      operations: { incidents: [{ severity: "minor" }] },
    });
    const drift = eventReportDrift(atSubmission, now);
    expect(drift.get("money.paidSpend")).toEqual({
      atSubmission: 50,
      now: 110,
    });
    expect(drift.get("money.net")?.now).toBeCloseTo(90.1);
    expect(drift.has("money.income")).toBe(false);
    expect(drift.has("operations.incidents")).toBe(false);
  });

  test("a stream that appears or goes away has drifted", () => {
    const now = computeEventReport({
      money: {
        ...EMPTY_MONEY,
        expenses: [{ status: "paid", amount: 50 }],
        sales: [{ amount: 30, tax: 0 }],
      },
      goods: null,
      sponsors: null,
      team: null,
      operations: { incidents: [{ severity: "minor" }] },
    });
    const drift = eventReportDrift(atSubmission, now);
    expect(drift.get("money.incomeStreams.ticket_sales.total")).toEqual({
      atSubmission: 200.1,
      now: null,
    });
    expect(
      drift.get(`money.incomeStreams.${MERCHANDISE_SOURCE}.total`),
    ).toEqual({ atSubmission: null, now: 30 });
  });

  test("ignores float noise below a cent", () => {
    const now = structuredClone(atSubmission);
    now.money!.net += 0.001;
    expect(eventReportDrift(atSubmission, now).size).toBe(0);
  });

  test("compares only sections present on both sides", () => {
    const hidden = { ...atSubmission, money: null };
    expect(eventReportDrift(hidden, atSubmission).size).toBe(0);
    expect(eventReportDrift(atSubmission, hidden).size).toBe(0);
  });
});
