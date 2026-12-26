/** The advisor's answer shape and its validator. A model may only explain a
 * ranking computed elsewhere (see fit.ts) and may only cite facts an
 * evidence pack already carries (see evidence.ts); this module is the gate
 * that enforces both, mirroring validateClaims in
 * scripts/collector/assist.ts. See docs/AI_ADVISOR_PLAN.md. */
import { z } from "zod";
import type { EvidencePack } from "./evidence";

const point = z.object({
  text: z.string().trim().min(1).max(280),
  cite: z.array(z.string().trim().min(1).max(160)).max(6),
});
export const pickSchema = z.object({
  slug: z.string().trim().min(1).max(100),
  reasons: z.array(point).max(5),
  cautions: z.array(point).max(5),
});
export const answerSchema = z
  .object({
    summary: z.string().trim().min(1).max(400),
    picks: z.array(pickSchema).max(5),
    missing: z.array(z.string().trim().min(1).max(160)).max(10),
    followUp: z.string().trim().min(1).max(200).nullable(),
  })
  .strict();
export type Answer = z.infer<typeof answerSchema>;

/** Every figure in a text in one comparable form, so "₹15 lakh", "15,00,000"
 * and "1500000" are the same claim while "15" and "1500000" are not. In "10–15
 * lakh" the unit belongs to both ends. */
function claimedNumbers(text: string) {
  const unit = String.raw`(?:lakhs?|lacs?|crores?|cr|thousand|%)(?![a-z])`;
  const spread = text.replace(
    new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)(\s*(?:-|–|to)\s*₹?\s*\d[\d,]*(?:\.\d+)?\s*(${unit}))`, "gi"),
    "$1 $3$2",
  );
  return [...spread.matchAll(new RegExp(String.raw`(\d[\d,]*(?:\.\d+)?)\s*(${unit})?`, "gi"))].map((m) => {
    const n = Number(m[1].replace(/,/g, ""));
    const by = m[2]?.toLowerCase() ?? "";
    if (by === "%") return n + "%";
    const scale = /^la/.test(by) ? 100_000 : /^c/.test(by) ? 10_000_000 : by ? 1000 : 1;
    return String(Math.round(n * scale * 100) / 100);
  });
}

/** A digit inside a brand's own name ("99 Pancakes") is not a claim. */
const withoutNames = (text: string, packs: EvidencePack[]) =>
  packs.reduce((rest, pack) => rest.replaceAll(pack.name, " "), text);

export type ValidatedPick = {
  slug: string;
  name: string;
  category: string;
  website: string;
  reasons: { text: string; cite: string[] }[];
  cautions: { text: string; cite: string[] }[];
};

export type Validated = {
  summary: string;
  picks: ValidatedPick[];
  missing: string[];
  followUp: string | null;
  droppedPoints: number;
  droppedPicks: number;
};

/** Words about how the answer was made mean nothing to a visitor. */
const internal = /\b(?:evidence|supplied|provided|fact) packs?\b|\bpacks\b|\bslugs?\b|\bfact ids?\b/i;
/** The page takes one sentence and answers it. It cannot carry out an offer. */
const offer = /\b(?:would you like me|do you want me|want me|shall i|should i|can i|i can|i could|i will|i'll|let me)\b/i;

/** Words that mark a figure as the visitor's own. */
const aboutVisitor = /\b(?:your|budget|aap(?:ke|ka|ki)|tamar[aoiu]|tamaru)\b|बजट|आपक|બજેટ|તમાર/i;

/** `query` is what the visitor wrote: the summary may repeat their own figures
 * back to them. A summary with any other unsupported figure is replaced by
 * `fallbackSummary`, and unsupported side notes are dropped. */
export function validateAnswer(
  answer: Answer,
  packs: EvidencePack[],
  query = "",
  fallbackSummary = "These published brands matched what you described.",
): Validated {
  const byPack = new Map(packs.map((p) => [p.slug, p]));
  let droppedPoints = 0;
  let droppedPicks = 0;
  const own = new Set(claimedNumbers(query));

  const keepPoints = (points: { text: string; cite: string[] }[], factIds: Set<string>, facts: Map<string, string>) => {
    const kept: { text: string; cite: string[] }[] = [];
    for (const point of points) {
      const cite = point.cite.filter((id) => factIds.has(id));
      const cited = new Set(cite.flatMap((id) => claimedNumbers(facts.get(id) ?? "")));
      const claimed = claimedNumbers(withoutNames(point.text, packs));
      // "From ₹1 lakh, so it fits your ₹2 lakh budget": the second figure is the
      // visitor's. It must be called theirs and stand beside the brand's own.
      const comparing = aboutVisitor.test(point.text) && claimed.some((n) => cited.has(n));
      const backed = claimed.every((n) => cited.has(n) || (comparing && own.has(n)));
      if (cite.length === point.cite.length && backed && cite.length) kept.push({ ...point, cite });
      else droppedPoints++;
    }
    return kept;
  };

  const picks: ValidatedPick[] = [];
  for (const pick of answer.picks) {
    const pack = byPack.get(pick.slug);
    if (!pack) {
      droppedPicks++;
      continue;
    }
    const factIds = new Set(pack.facts.map((f) => f.id));
    const facts = new Map(pack.facts.map((f) => [f.id, f.value]));
    const reasons = keepPoints(pick.reasons, factIds, facts);
    const cautions = keepPoints(pick.cautions, factIds, facts);
    if (!reasons.length) {
      droppedPicks++;
      continue;
    }
    picks.push({ slug: pack.slug, name: pack.name, category: pack.category, website: pack.website, reasons, cautions });
  }

  const known = new Set([
    ...claimedNumbers(query),
    ...packs.flatMap((p) => p.facts.flatMap((f) => claimedNumbers(f.value))),
  ]);
  const supported = (text: string) =>
    claimedNumbers(withoutNames(text, packs)).every((n) => known.has(n));
  // "3 brands fit" counts the picks; it is not a figure about a brand.
  const uncounted = answer.summary.replace(/\b[1-5] (?=(?:published |matching )?(?:brands?|picks?|options?|franchises?)\b)/gi, "");

  return {
    summary: supported(uncounted) && !internal.test(answer.summary) ? answer.summary : fallbackSummary,
    picks,
    missing: answer.missing.filter((item) => supported(item) && !internal.test(item)),
    followUp:
      answer.followUp && /\?$/.test(answer.followUp) && supported(answer.followUp) && !internal.test(answer.followUp) && !offer.test(answer.followUp)
        ? answer.followUp
        : null,
    droppedPoints,
    droppedPicks,
  };
}
