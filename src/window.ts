/** Turn local start and end dates (YYYY-MM-DD, both optional) into a kickoff window. */
export function dateWindow(from: string, to: string, tz: number, now = Date.now()) {
  const today = new Date(now + tz * 60_000).toISOString().slice(0, 10);
  const first = from || today;
  const last = to || first;
  const midnight = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) throw new RangeError(`Bad date: ${d}`);
    return t - tz * 60_000;
  };
  const start = Math.max(midnight(first), now + 15 * 60_000);
  const end = midnight(last) + 24 * 3_600_000;
  if (last < first) throw new RangeError("End date is before start date.");
  if (last < today) throw new RangeError("Those dates are in the past.");
  if (end > now + 30 * 24 * 3_600_000) throw new RangeError("End date must be within the next 29 days.");
  return { from: first, to: last, start, end, timelineHours: Math.max(12, Math.ceil((end - now) / 3_600_000)) };
}
export type Window = ReturnType<typeof dateWindow>;
