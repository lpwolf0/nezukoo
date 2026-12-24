/** Optional Gemini review. It can only REJECT supplied legs; it never invents matches, odds or picks. */
export interface Reviewable {
  key: string;
  home: string;
  away: string;
  league: string;
  date: string;
  market: string;
  pick: string;
  odds: number;
  why: string;
}

export type ReviewSport = "Football" | "Basketball";

type GeminiResponse = {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  error?: { message?: string; status?: string };
};

function parseRejects(text: string, validKeys: Set<string>): Map<string, string> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Gemini returned no readable JSON review");

  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as {
    reject?: Array<{ key?: unknown; reason?: unknown }>;
  };
  if (!Array.isArray(parsed.reject)) throw new Error("Gemini review did not contain a reject list");

  const rejected = new Map<string, string>();
  for (const item of parsed.reject) {
    if (typeof item?.key !== "string" || !validKeys.has(item.key)) continue;
    if (typeof item.reason !== "string" || !item.reason.trim()) continue;
    rejected.set(item.key, item.reason.trim().slice(0, 500));
  }
  return rejected;
}

/**
 * Search-grounded review shared by football and basketball prediction builders.
 * The model is deliberately limited to rejecting supplied picks for concrete,
 * verifiable reasons. A missing/uncertain fact must never become a rejection.
 */
export async function reviewLegs(legs: Reviewable[], sport: ReviewSport = "Football"): Promise<Map<string, string>> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
  if (!legs.length) return new Map();

  const sportChecks = sport === "Football"
    ? "Check confirmed injuries, suspensions, likely rotation, recent team news, postponements and match motivation."
    : "Check confirmed player injuries/availability, suspensions where relevant, rotation, rest days, back-to-back scheduling, recent team news and postponements. Consider whether the selected points total/period is affected by a key player's absence.";

  const prompt = [
    `You are a cautious ${sport.toLowerCase()} fixture and pick risk reviewer.`,
    sportChecks,
    "Use Google Search to look for current, credible information for the exact fixture and date. Prefer official club/league/team sources and reputable sports reporting.",
    "Reject a pick only when you find a concrete, relevant fact that materially undermines it. Do not reject because of generic uncertainty, weak form alone, speculation, or an unverified rumour.",
    "Never invent facts, sources, matches, odds, markets or picks. Do not change the supplied picks. If evidence is absent or uncertain, leave the pick out of the reject list.",
    'Return only valid JSON in this exact shape: {"reject":[{"key":"the exact supplied key","reason":"short concrete reason"}]}. Return an empty reject array when no pick meets the rejection standard.',
    "Picks to review:",
    JSON.stringify(legs),
  ].join("\n\n");

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 4000 },
      }),
    },
  );

  const body = await response.json().catch(() => ({})) as GeminiResponse;
  if (!response.ok) {
    const detail = body.error?.message?.trim();
    throw new Error(`Gemini request failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`);
  }

  const text = (body.candidates ?? [])
    .flatMap((candidate) => candidate.content?.parts ?? [])
    .map((part) => part.text ?? "")
    .join("\n")
    .trim();
  if (!text) {
    const reason = body.candidates?.[0]?.finishReason;
    throw new Error(`Gemini returned no review text${reason ? ` (${reason})` : ""}`);
  }

  return parseRejects(text, new Set(legs.map((leg) => leg.key)));
}

/** Convenience entry point for a basketball prediction builder. */
export async function reviewBasketballLegs(legs: Reviewable[]): Promise<Map<string, string>> {
  return reviewLegs(legs, "Basketball");
}
