/** One input at fault and what is wrong with it. */
export type FieldIssue = { field: string; error: string };

/**
 * What a form parser answers. `field` is optional and additive (#1082 Phase 2):
 * a parser that knows which input was at fault names it, so a caller can show
 * the message against that field rather than only at the top of the form.
 * Parsers that do not name one behave exactly as they did.
 *
 * `errors` is additive the same way (#1975): a parser that checks a list of
 * rows reports every problem it found, so a form can mark them all at once
 * instead of one per save. `error`/`field` are then its first entry.
 */
export type ParseResult<T> =
  { data: T } | { error: string; field?: string; errors?: FieldIssue[] };
