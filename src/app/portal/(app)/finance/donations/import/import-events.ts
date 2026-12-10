/** An event the donation import can assign a whole file to (#1954). */
export type ImportEventOption = {
  id: string;
  name: string;
  starts_at: string;
};

/**
 * Nearest first, in either direction: a fundraiser's export is reconciled
 * around the event -- the gifts before it and the stragglers after -- so the
 * events closest to today are the likely answer and a three-year-old one is
 * not. Ties and unreadable dates fall back to the name.
 */
export function orderImportEvents(
  events: readonly ImportEventOption[],
  now: Date = new Date(),
): ImportEventOption[] {
  const distance = (event: ImportEventOption) => {
    const time = Date.parse(event.starts_at);
    return Number.isNaN(time)
      ? Number.POSITIVE_INFINITY
      : Math.abs(time - now.getTime());
  };
  return [...events].sort(
    (a, b) => distance(a) - distance(b) || a.name.localeCompare(b.name),
  );
}
