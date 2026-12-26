/** Reads a franchise offer a visitor pasted. Every term and warning is tied to
 * a line that is really in the text: `validateReading` refuses anything a model
 * returns that is not, mirroring validateClaims in scripts/collector/assist.ts.
 * The pattern rules need no model, so the checker still works without one. */
import { z } from "zod";
import { money, type Brand } from "../catalog";
import { searchText } from "../search";
import {
  indicArea,
  indicCurrency,
  indicCurrencyAfter,
  indicDenial,
  indicLabels,
  indicRange,
  indicUnits,
  indicWarnings,
  indicYears,
  normalizeOffer,
} from "./indic";
import {
  termFields,
  termInfo,
  warningInfo,
  warningKinds,
  type OfferComparison,
  type OfferReport,
  type OfferTerm,
  type OfferWarning,
  type TermField,
  type WarningKind,
} from "./terms";

/** Personal details are not needed to read an offer, so they are removed
 * before any other step, including before the text reaches a model. */
export function redact(text: string) {
  return normalizeOffer(text)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email removed]")
    .replace(/[\w.+-]{2,}@[a-z]{2,}\b/gi, "[UPI ID removed]")
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, "[PAN removed]")
    .replace(/(?<!\d|\d[,.])(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d|,\d)/g, "[phone removed]")
    .replace(/(?<!\d|\d[,.])\d{4}[\s-]\d{4}[\s-]\d{4}(?!\d)/g, "[ID number removed]")
    .replace(/(?<!\d|\d[,.])\d{11,18}(?!\d|,\d)/g, "[account number removed]");
}

/** One spelling of a passage, for checking that a quote is in the text. */
export const literal = (value: string) =>
  value.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/** A full stop after "Rs", "रु", "sq" and similar does not end a sentence. */
const sentences = (text: string) =>
  text
    .split(/(?<!\b(?:rs|no|sq|ft|approx|ltd|pvt|inr))(?<!रु|રૂ|ચો)[.!?।](?=\s|$)|\n+/i)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 3);

const number = String.raw`\d[\d,]*(?:\.\d+)?`;
const unit = String.raw`(?:(?:lakhs?|lacs?|crores?|cr|thousand|k|l)\b|${Object.values(indicUnits).join("|")})`;
const currency = String.raw`(?:₹|\b(?:rs\.?|inr)|${indicCurrency})`;
const to = `(?:-|–|to|${indicRange})`;
const amount = new RegExp(
  `(?:${currency}\\s*)?${number}(?:\\s*${unit})?(?:\\s*${to}\\s*(?:${currency}\\s*)?${number}(?:\\s*${unit})?)?(?:\\s*(?:${indicCurrencyAfter}))?`,
  "gi",
);
const isMoney = (value: string) =>
  new RegExp(`${currency}|\\d\\s*${unit}`, "i").test(value) ||
  /\d{5,}|\d,\d{2,3}/.test(value);

const multiplier = (word: string | undefined) => {
  if (!word) return undefined;
  if (new RegExp(`^(?:l|${indicUnits.lakh})`, "i").test(word)) return 100_000;
  if (new RegExp(`^(?:c|${indicUnits.crore})`, "i").test(word)) return 10_000_000;
  return 1000;
};

/** "₹5–8 lakh" → 500000 to 800000. Undefined when no rupee amount is stated. */
export function parseRupees(value: string): { min: number; max: number } | undefined {
  if (/%/.test(value) || !isMoney(value)) return undefined;
  const found = [...value.matchAll(new RegExp(`(${number})\\s*(${unit})?`, "gi"))]
    .slice(0, 2)
    .map((m) => ({ n: Number(m[1].replace(/,/g, "")), by: multiplier(m[2]) }));
  if (!found.length) return undefined;
  // "5 to 8 lakh": the unit belongs to both ends when the first is bare.
  if (found[1]?.by && !found[0].by && found[0].n < 1000) found[0].by = found[1].by;
  const amounts = found.map(({ n, by }) => n * (by ?? 1)).filter((n) => n > 0);
  if (!amounts.length) return undefined;
  return { min: Math.min(...amounts), max: Math.max(...amounts) };
}

type Reader = { label: RegExp; read: (after: string) => string | undefined };
const firstMoney = (after: string) =>
  [...after.matchAll(amount)].map((m) => m[0].trim()).find(isMoney);
const match = (pattern: RegExp) => (after: string) => after.match(pattern)?.[0].trim();
const nothing = () => undefined;

const readers: Record<TermField, Reader> = {
  investment: { label: /\b(?:total |initial |setup |project )*(?:investment|project cost|setup cost)\b/i, read: firstMoney },
  franchiseFee: { label: /\bfranchis(?:e|ee|ing) fees?\b|\blicen[cs]e fee\b|\bbrand fee\b/i, read: firstMoney },
  royalty: {
    label: /\broyalt(?:y|ies)\b/i,
    read: (after) => match(/\d+(?:\.\d+)?\s*%/)(after) ?? firstMoney(after),
  },
  marketingFee: {
    label: /\b(?:marketing|advertising|brand(?:ing)? promotion) (?:fees?|charges?|contribution|fund)\b/i,
    read: (after) => match(/\d+(?:\.\d+)?\s*%/)(after) ?? firstMoney(after),
  },
  securityDeposit: { label: /\b(?:security|refundable) deposit\b/i, read: firstMoney },
  workingCapital: { label: /\bworking capital\b/i, read: firstMoney },
  area: {
    label: /\b(?:area|space|shop size|carpet|sq\.?\s?ft|sqft|square f(?:ee|oo)t)\b/i,
    read: nothing,
  },
  agreementTerm: {
    label: /\b(?:agreement|contract|franchise) (?:term|period|tenure|duration)\b|\btenure\b|\bterm of (?:the |this )?(?:agreement|contract)\b/i,
    read: match(new RegExp(`\\d+(?:\\.\\d+)?\\s*(?:years?|yrs?|months?|${indicYears})`, "i")),
  },
  territory: { label: /\bterritor(?:y|ial|ies)\b|\bexclusiv(?:e|ity)\b|\bprotected area\b/i, read: nothing },
  training: { label: /\btraining\b/i, read: nothing },
  exit: { label: /\bexit\b|\bresale\b|\bbuy ?back\b|\bterminat(?:e|es|ed|ion)\b|\btransfer of (?:the )?(?:franchise|outlet)\b/i, read: nothing },
};
const areaValue = new RegExp(
  `${number}(?:\\s*${to}\\s*${number})?\\s*(?:sq\\.?\\s?ft|sqft|square f(?:ee|oo)t|${indicArea})`,
  "i",
);
/** The first place the text names the term, in any of the three languages. */
const findLabel = (field: TermField, text: string) =>
  [readers[field].label.exec(text), indicLabels[field].exec(text)]
    .filter((m) => m !== null)
    .sort((a, b) => a.index - b.index)[0];
const anyLabel = (field: TermField, text: string) =>
  termFields.some((other) => other !== field && findLabel(other, text));

/** Finds a term by its written label. A figure is read only when it follows
 * that label and no other label stands between them; otherwise the line is
 * shown with no value, because which term a loose figure belongs to is unclear. */
function findTerm(field: TermField, lines: string[]): OfferTerm | undefined {
  let mentioned: OfferTerm | undefined;
  for (const line of lines) {
    const excerpt = line.slice(0, 400);
    if (field === "area") {
      const value = excerpt.match(areaValue)?.[0];
      if (value) return { field, value, excerpt };
    }
    const label = findLabel(field, excerpt);
    if (!label) continue;
    const after = excerpt.slice(label.index + label[0].length);
    const value = readers[field].read(after);
    if (value && !anyLabel(field, after.slice(0, after.indexOf(value))))
      return { field, value, excerpt };
    mentioned ??= { field, value: null, excerpt };
  }
  return mentioned;
}

const denial = /\b(?:no|not|never|without|cannot|can't|don't|doesn't)\b[^.]{0,30}\b(?:guarant|assur|promis|fixed)/i;
const patterns: Record<WarningKind, RegExp> = {
  guaranteedReturns:
    /\b(?:guaranteed|assured|fixed|sure[- ]?shot|risk[- ]?free|100%)\b[^.]{0,40}\b(?:returns?|profits?|income|roi|earnings?|payouts?|success)\b|\b(?:returns?|profits?|income|roi)\b[^.]{0,20}\b(?:guaranteed|assured)\b|\b(?:no|zero)[- ]risk\b/i,
  nonRefundable: /\bnon[- ]?refundable\b|\b(?:not|no)\b(?: be)? refund(?:able|ed|s)?\b|\bforfeit(?:ed|ure)?\b/i,
  personalPayment:
    /\b(?:pay|paid|payment|transfer|deposit|send)\b[^.]{0,60}\b(?:personal|individual|my|savings?)\b[^.]{0,20}\b(?:account|upi|gpay|paytm|phonepe|number)\b/i,
  urgency:
    /\b(?:limited (?:time|period|slots?|seats?|offer)|only (?:a few|\d+) (?:slots?|seats?|cit(?:y|ies)|territor(?:y|ies)|franchises?)|offer (?:ends|valid|expires)|today only|book now|last chance|hurry|pay (?:today|now|immediately))\b/i,
  lockIn: /\block[- ]?in\b/i,
  penalty: /\bpenalt(?:y|ies)\b|\bliquidated damages\b/i,
  oneSidedTermination:
    /\b(?:franchisor|company|brand)\b[^.]{0,60}\b(?:may|can|reserves? the right to|shall be entitled to)\b[^.]{0,30}\bterminat/i,
  changeableTerms:
    /\b(?:reserves? the right|may|can|sole discretion)\b[^.]{0,50}\b(?:change|revise|modify|increase|amend)\b|\bsubject to change\b/i,
  mandatoryPurchase:
    /\b(?:must|shall|mandatory|compulsory|required to|only)\b[^.]{0,50}\b(?:purchased?|buy|bought|procured?|sourced?)\b[^.]{0,50}\b(?:from|through)\b/i,
  nonCompete: /\bnon[- ]?compet(?:e|ition)\b|\bshall not\b[^.]{0,60}\b(?:similar|compet(?:ing|itive))\b/i,
};

const denied = (kind: WarningKind, line: string) =>
  kind === "guaranteedReturns" && (denial.test(line) || indicDenial.test(line));

function findWarnings(lines: string[]): OfferWarning[] {
  return warningKinds.flatMap((kind) => {
    const line = lines.find(
      (l) => (patterns[kind].test(l) || indicWarnings[kind].test(l)) && !denied(kind, l),
    );
    return line ? [{ kind, excerpt: line.slice(0, 400) }] : [];
  });
}

export const readingSchema = z
  .object({
    terms: z
      .array(
        z
          .object({
            field: z.enum(termFields),
            value: z.string().min(1).max(200),
            excerpt: z.string().min(3).max(400),
          })
          .strict(),
      )
      .max(30),
    warnings: z
      .array(
        z
          .object({ kind: z.enum(warningKinds), excerpt: z.string().min(8).max(400) })
          .strict(),
      )
      .max(20),
  })
  .strict();
export type Reading = z.infer<typeof readingSchema>;

/** Keeps only what the text itself says: the quoted line must be in the offer
 * and the value must be in that line. */
export function validateReading(text: string, reading: Reading) {
  const document = literal(text);
  const inText = (excerpt: string) =>
    Boolean(literal(excerpt)) && document.includes(literal(excerpt));
  const terms = reading.terms.filter(
    (t) =>
      inText(t.excerpt) &&
      Boolean(literal(t.value)) &&
      literal(t.excerpt).includes(literal(t.value)),
  );
  const warnings = reading.warnings.filter(
    (w) => inText(w.excerpt) && !denied(w.kind, w.excerpt),
  );
  return {
    terms,
    warnings,
    dropped:
      reading.terms.length - terms.length + reading.warnings.length - warnings.length,
  };
}

/** Compares the offer with figures the catalogue documents for the brand. A
 * brand can document several formats, so the full documented span is used. */
export function compareOffer(terms: OfferTerm[], brand: Brand): OfferComparison[] {
  const rows: OfferComparison[] = [];
  const add = (
    field: TermField,
    figures: { min: number; max: number; source: string }[],
  ) => {
    const cited = figures.flatMap((f) => {
      const checked = brand.sources.find((s) => s.url === f.source)?.checked;
      return checked ? [{ ...f, checked }] : [];
    });
    if (!cited.length) return;
    const min = Math.min(...cited.map((f) => f.min));
    const max = Math.max(...cited.map((f) => f.max));
    for (const term of terms.filter((t) => t.field === field && t.value)) {
      const offer = parseRupees(term.value!);
      if (!offer) continue;
      rows.push({
        field,
        offer: term.value!,
        documented:
          min === max ? money(min) : max === Infinity ? "From " + money(min) : money(min) + " – " + money(max),
        differs: offer.max < min || offer.min > max,
        source: cited[0].source,
        checked: cited[0].checked,
      });
    }
  };
  add(
    "investment",
    brand.models.flatMap((m) =>
      m.minInvestment == null && m.maxInvestment == null
        ? []
        : [{ min: m.minInvestment ?? 0, max: m.maxInvestment ?? Infinity, source: m.source }],
    ),
  );
  add(
    "franchiseFee",
    brand.models.flatMap((m) => (m.fee == null ? [] : [{ min: m.fee, max: m.fee, source: m.source }])),
  );
  return rows;
}

export function findBrand(name: string | undefined, brands: Brand[]) {
  const wanted = searchText(name ?? "");
  if (!wanted) return undefined;
  return (
    brands.find((b) => searchText(b.name) === wanted) ??
    brands.find((b) => b.aliases?.some((a) => searchText(a.name) === wanted))
  );
}

/** Builds the report. `reading` is a model's answer, already validated. The
 * rules fill in whatever it left out, so a term it missed is never reported
 * as absent when the text plainly names it. */
export function buildReport(
  text: string,
  reading: Pick<Reading, "terms" | "warnings"> | undefined,
  brand: Brand | undefined,
): OfferReport {
  const lines = sentences(normalizeOffer(text));
  const terms: OfferTerm[] = [];
  const seen = new Set<string>();
  for (const field of termFields) {
    const read = reading?.terms.filter((t) => t.field === field) ?? [];
    const found: (OfferTerm | undefined)[] = read.length ? read : [findTerm(field, lines)];
    for (const term of found) {
      if (!term) continue;
      const key = field + "/" + literal(term.value ?? "");
      if (seen.has(key)) continue;
      seen.add(key);
      terms.push(term);
    }
  }
  const warnings: OfferWarning[] = [];
  for (const warning of [...(reading?.warnings ?? []), ...findWarnings(lines)])
    if (!warnings.some((w) => w.kind === warning.kind)) warnings.push(warning);
  warnings.sort((a, b) => warningKinds.indexOf(a.kind) - warningKinds.indexOf(b.kind));

  const missing = termFields.filter((field) => !terms.some((t) => t.field === field));
  return {
    usedModel: Boolean(reading),
    terms,
    missing,
    warnings,
    questions: [
      ...warnings.map((w) => warningInfo[w.kind].question),
      ...missing.map((field) => termInfo[field].question),
    ],
    brand: brand ? { name: brand.name, slug: brand.slug } : null,
    comparison: brand ? compareOffer(terms, brand) : [],
  };
}
