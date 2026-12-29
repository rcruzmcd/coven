import type { Metadata } from "next";
import Link from "next/link";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EventTotalsTable, RevenueBySourceTable } from "./report-tables";
import {
  computeFinanceSummary,
  SPEND_STATUSES,
  summarizeByEvent,
  summarizeRevenueBySource,
  summarizeSpendByStatus,
  toFinanceReportData,
  type FinanceReportData,
} from "./summary";
import {
  fiscalYearForDate,
  fiscalYearToDateRange,
  formatFiscalYearLabel,
  getFiscalYearStartMonth,
} from "@/lib/fiscal-year";
import { formatCurrency, formatNumber } from "@/lib/format";
import { getOrgTimeZone } from "@/lib/org-timezone";
import { todayInZone, utcDateFromIsoDay } from "@/lib/time";
import { EmptyState } from "@/components/portal/empty-state";

type FinanceReportsPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isDateInput(value: string | undefined): value is string {
  return (
    !!value && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value))
  );
}

const selectClassName =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

// event_revenue has no currency column and CURRENCIES is USD-only across
// Finance today, so every figure on this page is formatted as USD.
export const metadata: Metadata = {
  title: "Financial Reports",
};

export default async function FinancialReportsPage({
  searchParams,
}: FinanceReportsPageProps) {
  const supabase = await createSupabaseServerClient();

  const params = await searchParams;
  const raw = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };

  // Financial reporting is annual, so the page opens on fiscal-year-to-date
  // rather than the current month the inventory report defaults to. The
  // boundary is the org's fiscal year (July by default), not January -- a
  // winter season would otherwise be split across two reports.
  // "Now" is the organization's day, not the server's: the RPC buckets this
  // range in the org's zone (#1065), and a range end taken off the server's
  // UTC clock disagrees with it all evening.
  const [orgTimeZone, fiscalYearStartMonth] = await Promise.all([
    getOrgTimeZone(supabase),
    getFiscalYearStartMonth(supabase),
  ]);
  const now = utcDateFromIsoDay(todayInZone(orgTimeZone));
  const fiscalYearLabel = formatFiscalYearLabel(
    fiscalYearForDate(now, fiscalYearStartMonth),
  );
  const defaults = fiscalYearToDateRange(now, fiscalYearStartMonth);
  const fromParam = raw("from");
  const toParam = raw("to");
  const fromDate = isDateInput(fromParam) ? fromParam : defaults.from;
  const toDate = isDateInput(toParam) ? toParam : defaults.to;

  // The RPC rejects an inverted range; catch it here so the reader gets a
  // sentence instead of a failed request.
  const rangeInverted = fromDate > toDate;

  let data: FinanceReportData | null = null;
  let loadError: string | null = null;

  if (!rangeInverted) {
    const { data: rpcData, error } = await supabase.rpc(
      "get_finance_report_data",
      { p_from: fromDate, p_to: toDate },
    );

    if (error) {
      loadError = "Could not load financial reports. Please try again.";
    } else {
      data = toFinanceReportData(rpcData);
    }
  }

  const summary = data ? computeFinanceSummary(data) : null;
  const revenueBySource = data
    ? summarizeRevenueBySource(
        data.revenue,
        data.sales,
        data.giveaway_ticket_sales,
        data.partner_ride,
      )
    : [];
  const expensesByStatus = data ? summarizeSpendByStatus(data.expenses) : [];
  const reimbursementsByStatus = data
    ? summarizeSpendByStatus(data.reimbursements)
    : [];
  const byEvent = data
    ? summarizeByEvent(
        data.revenue,
        [...data.expenses, ...data.reimbursements],
        data.monetary_donations,
        data.sales,
        data.giveaway_ticket_sales,
        data.partner_ride,
      )
    : [];

  const hasCustomRange = fromDate !== defaults.from || toDate !== defaults.to;

  const summaryCards = summary
    ? [
        {
          label: "Income",
          value: formatCurrency(summary.income),
          caption:
            "Event revenue, merchandise sales, giveaway tickets and partner rides, less ride refunds",
        },
        {
          label: "Merchandise sales",
          value: formatCurrency(summary.salesTotal),
          caption: `${formatNumber(summary.salesCount)} sale${
            summary.salesCount === 1 ? "" : "s"
          } recorded, net of sales tax`,
        },
        {
          label: "Monetary donations",
          value: formatCurrency(summary.cashDonations),
          caption: `${formatNumber(summary.cashDonationCount)} gift${
            summary.cashDonationCount === 1 ? "" : "s"
          } received`,
        },
        {
          label: "Expenses paid",
          value: formatCurrency(summary.paidSpend),
          caption: "Expenses and reimbursements marked paid",
        },
        {
          label: "Net",
          value: formatCurrency(summary.net),
          caption: "Income and monetary donations, less expenses paid",
        },
        {
          label: "In-kind donations",
          value: formatCurrency(summary.inKindValue),
          caption: `${formatNumber(summary.inKindItemCount)} item${
            summary.inKindItemCount === 1 ? "" : "s"
          } donated, at face value`,
        },
        // Outside Income and Net on purpose (#997): collected tax is the
        // state's money passing through, and a report that folded it into
        // income would overstate what the org earned by exactly what it owes.
        {
          label: "Sales tax collected",
          value: formatCurrency(summary.salesTaxTotal),
          caption: "Held for remittance — not counted as income",
        },
      ]
    : [];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="w-fit">
            <h1 className="brand-display text-4xl font-semibold tracking-brand sm:text-5xl">
              Financial Reports
            </h1>
            <div className="rainbow-accent mt-3 w-full" />
          </div>
          <p className="app-muted mt-3 max-w-2xl text-sm">
            Summary of income, expenses, and donations across the selected
            period, computed live from event revenue, merchandise sales,
            giveaway ticket sales, partner ride payments, expenses,
            reimbursements, monetary donations, and donation intake.
          </p>
        </div>
      </div>

      {rangeInverted ? (
        <Card className="mt-6">
          <CardContent className="app-muted px-4 py-6 text-sm">
            The <strong className="text-foreground">from</strong> date (
            {fromDate}) is after the{" "}
            <strong className="text-foreground">to</strong> date ({toDate}).
            Pick a range that starts before it ends.
          </CardContent>
        </Card>
      ) : loadError ? (
        <Card className="mt-6">
          <CardContent className="app-muted px-4 py-6 text-sm">
            {loadError}
          </CardContent>
        </Card>
      ) : summary ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {summaryCards.map((card) => (
            <Card key={card.label}>
              <CardHeader>
                <CardTitle className="app-muted text-sm font-semibold">
                  {card.label}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <p className="brand-display text-4xl font-semibold tracking-brand">
                  {card.value}
                </p>
                <p className="app-muted mt-2 text-sm">{card.caption}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : null}

      <div className="rainbow-surface mt-6 rounded-xl border border-[var(--line)] p-4 shadow-md">
        <form
          method="get"
          className="flex flex-wrap items-end justify-end gap-3"
        >
          <div className="flex w-40 flex-col gap-1">
            <label
              htmlFor="from"
              className="app-muted text-xs font-semibold uppercase tracking-[0.1em]"
            >
              From
            </label>
            <input
              id="from"
              name="from"
              type="date"
              defaultValue={fromDate}
              className={selectClassName}
            />
          </div>

          <div className="flex w-40 flex-col gap-1">
            <label
              htmlFor="to"
              className="app-muted text-xs font-semibold uppercase tracking-[0.1em]"
            >
              To
            </label>
            <input
              id="to"
              name="to"
              type="date"
              defaultValue={toDate}
              className={selectClassName}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="secondary">
              Filter
            </Button>
            {hasCustomRange && (
              <Button
                variant="ghost"
                nativeButton={false}
                render={<Link href="/portal/finance/reports" />}
              >
                Reset to {fiscalYearLabel}
              </Button>
            )}
          </div>
        </form>
      </div>

      {summary && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Income by source</CardTitle>
              </CardHeader>
              <CardContent className="px-0">
                {revenueBySource.length === 0 ? (
                  <EmptyState
                    className="py-4"
                    title="No revenue recorded in this period"
                    description="Widen the date range above, or record income under Finance › Revenue or Finance › Sales."
                  />
                ) : (
                  <RevenueBySourceTable rows={revenueBySource} />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Spend by status</CardTitle>
              </CardHeader>
              <CardContent className="px-0">
                {/* Not a PortalDataTable: four rows in the workflow's own
                    order, where sorting has nothing to offer and pagination
                    would never appear. It takes the shared sticky header and
                    stays server-rendered. */}
                <Table stickyHeader="page">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Status</TableHead>
                      <TableHead>Expenses</TableHead>
                      <TableHead>Reimbursements</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {SPEND_STATUSES.map((status) => (
                      <TableRow key={status}>
                        <TableCell className="capitalize">{status}</TableCell>
                        <TableCell>
                          {formatCurrency(
                            expensesByStatus.find(
                              (row) => row.status === status,
                            )?.total ?? 0,
                          )}
                        </TableCell>
                        <TableCell>
                          {formatCurrency(
                            reimbursementsByStatus.find(
                              (row) => row.status === status,
                            )?.total ?? 0,
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Income and paid spend by event</CardTitle>
            </CardHeader>
            <CardContent className="px-0">
              <EventTotalsTable rows={byEvent} />
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
