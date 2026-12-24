/** The pick types the bet builder offers, and how SportyBet's markets map onto them. */
export const PICK_OPTIONS = [
  { key: "home", label: "Home win", group: "Full time result", marketId: "1", side: "home" },
  { key: "away", label: "Away win", group: "Full time result", marketId: "1", side: "away" },
  { key: "home1up", label: "Home 1UP", group: "1UP", marketId: "60200", side: "home" },
  { key: "away1up", label: "Away 1UP", group: "1UP", marketId: "60200", side: "away" },
  { key: "over", label: "Full time over", group: "Total goals", marketId: "18", side: "over" },
  { key: "under", label: "Full time under", group: "Total goals", marketId: "18", side: "under" },
  { key: "dc", label: "Double chance", group: "Cover", marketId: "10", side: "" },
  { key: "handicap", label: "Handicap", group: "Cover", marketId: "14", side: "" },
  { key: "asian", label: "Asian handicap", group: "Cover", marketId: "16", side: "" },
  { key: "homegoals", label: "Home team goals", group: "Individual goals", marketId: "19", side: "" },
  { key: "awaygoals", label: "Away team goals", group: "Individual goals", marketId: "20", side: "" },
  { key: "htover", label: "1st half over", group: "1st half", marketId: "68", side: "over" },
  { key: "hthome", label: "HT home", group: "1st half", marketId: "60", side: "home" },
  { key: "htdraw", label: "HT draw", group: "1st half", marketId: "60", side: "draw" },
  { key: "htaway", label: "HT away", group: "1st half", marketId: "60", side: "away" },
] as const;

export type PickKey = (typeof PICK_OPTIONS)[number]["key"];
export const PICK_KEYS = PICK_OPTIONS.map((o) => o.key) as [PickKey, ...PickKey[]];

/** The option an outcome belongs to, or undefined when the builder does not offer it. */
export function optionFor(marketId: string, outcomeName: string) {
  const name = outcomeName.trim().toLowerCase();
  return PICK_OPTIONS.find((o) => o.marketId === marketId && name.startsWith(o.side));
}

/** Empty means every option. */
export function chosenOptions(wanted: readonly string[] = []) {
  const unknown = wanted.filter((w) => !PICK_OPTIONS.some((o) => o.key === w));
  if (unknown.length) throw new RangeError(`Unknown pick type: ${unknown.join(", ")}`);
  return PICK_OPTIONS.filter((o) => !wanted.length || wanted.includes(o.key));
}
