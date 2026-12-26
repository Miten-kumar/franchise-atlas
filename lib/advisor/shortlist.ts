/** From a visitor's sentence to the brands the advisor may talk about. Pure
 * and free of any model, so `npm run advisor:eval` measures the same path the
 * page uses. */
import { matches, type Brand } from "../catalog";
import { parseIntent } from "../intelligence/intent";
import { evidencePack } from "./evidence";
import { areaFromQuery, fitScore, type AdvisorProfile } from "./fit";
import type { Validated } from "./answer";

/** Other uses of the same money. A budget alone must not turn "which stock
 * should I buy with 5 lakh" into five franchise suggestions. */
const otherSubject = /\b(?:stocks?|shares?|mutual funds?|sip|crypto\w*|bitcoin|fixed deposit|lottery)\b/i;
const business = /franchis|business|shop|store|dealership|dukan|outlet/i;

export function shortlist(query: string, brands: Brand[], names: string[]) {
  const intent = parseIntent(query, { brands: names });
  const { filters } = intent;
  const profile: AdvisorProfile = {
    budget: filters.budget ? Number(filters.budget) : undefined,
    city: filters.city,
    state: filters.state,
    category: filters.category,
    areaSqft: areaFromQuery(query),
  };
  const named = new Set(intent.brands);
  // With nothing to go on, every brand "matches", and five of them would be
  // shown as an answer to a question that was never about franchises.
  const elsewhere = otherSubject.test(query) && !business.test(query);
  const understood = !elsewhere && Boolean(Object.keys(filters).length || named.size || profile.areaSqft);
  const wanted = (brand: Brand) =>
    !named.size || named.has(brand.name) !== (intent.tool === "alternatives");
  const packs = understood
    ? brands
        .filter((brand) => wanted(brand) && matches(brand, filters))
        .map((brand) => ({ brand, fit: fitScore(brand, profile) }))
        .sort((a, b) => b.fit.total - a.fit.total)
        .slice(0, 5)
        .map(({ brand, fit }) => evidencePack(brand, fit))
    : [];
  return { intent, profile, understood, packs };
}

/** Said when the sentence names no budget, place, business type or brand. */
export const askForDetails: Validated = {
  summary: "Tell us your budget, city and the type of business you want, and we’ll look for brands that fit.",
  picks: [],
  missing: [],
  followUp: "What is your budget, and in which city?",
  droppedPoints: 0,
  droppedPicks: 0,
};
