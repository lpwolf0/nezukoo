/** Likeliest set of legs, one per match, whose total odds land within `tolerance` of `target`. */
export interface Leg { eventId: string; odds: number; chance: number }

export function bestSlip<T extends Leg>(legs: T[], target: number, maxLegs = 15, tolerance = 0.1): T[] | null {
  const matches = new Map<string, T[]>();
  for (const l of legs) matches.set(l.eventId, [...(matches.get(l.eventId) ?? []), l]);
  const lo = target * (1 - tolerance), hi = target * (1 + tolerance);
  type State = { legs: T[]; odds: number; chance: number };
  // One best state per (number of legs, odds bucket), so large targets stay fast.
  const states = new Map<string, State>([["0|0", { legs: [], odds: 1, chance: 1 }]]);
  let best: State | null = null;
  for (const options of matches.values()) {
    for (const s of [...states.values()]) {
      if (s.legs.length >= maxLegs) continue;
      for (const p of options) {
        const odds = s.odds * p.odds;
        if (odds > hi) continue;
        const next = { legs: [...s.legs, p], odds, chance: s.chance * p.chance };
        const key = `${next.legs.length}|${Math.round(Math.log(odds) * 100)}`;
        if ((states.get(key)?.chance ?? 0) < next.chance) states.set(key, next);
        if (odds >= lo && next.chance > (best?.chance ?? 0)) best = next;
      }
    }
  }
  return best?.legs ?? null;
}
