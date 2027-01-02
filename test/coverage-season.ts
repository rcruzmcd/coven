/**
 * Mid-October of the year `now` falls in: a moment the calendar coverage
 * reminder is showing.
 *
 * Relative, because `supabase/seed.sql` dates its sample observance to the day
 * the database was reset. A fixed October looks for the year after its own, and
 * on January 1 that became the year the seed had just filled in, so the
 * reminder was rightly empty and the test failed on every branch.
 */
export function coverageSeason(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), 9, 15, 12));
}
