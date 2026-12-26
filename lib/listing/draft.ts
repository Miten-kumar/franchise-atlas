/** Suggests values for the brand listing form from text the owner pasted. A
 * value is offered only with the line it was read from, and the owner reviews
 * and submits the form; nothing here saves anything. */
import { z } from "zod";
import { categories } from "../catalog";
import { buildReport, literal, parseRupees } from "../offer/check";

export const draftFields = [
  "brand",
  "category",
  "website",
  "originCity",
  "originState",
  "outletsCount",
  "minInvestment",
  "maxInvestment",
  "franchiseFee",
  "area",
] as const;
export type DraftField = (typeof draftFields)[number];
export type Suggestion = { field: DraftField; value: string; excerpt: string };
export type ListingDraft = { usedModel: boolean; suggestions: Suggestion[] };

const readFields = [
  "brand",
  "website",
  "originCity",
  "originState",
  "outletsCount",
  "investment",
  "franchiseFee",
  "area",
] as const;

export const listingReadingSchema = z
  .object({
    values: z
      .array(
        z
          .object({
            field: z.enum(readFields),
            value: z.string().min(1).max(200),
            excerpt: z.string().min(2).max(400),
          })
          .strict(),
      )
      .max(20),
    category: z
      .object({ name: z.enum(categories), excerpt: z.string().min(2).max(400) })
      .strict()
      .nullable(),
  })
  .strict();
export type ListingReading = z.infer<typeof listingReadingSchema>;

const limits = { brand: 160, originCity: 120, originState: 120, area: 120 } as const;
const upTo = /\b(?:up ?to|maximum|max\.?|below|under)\b|तक|સુધી/i;
const otherSites =
  /(?:^|\.)(?:facebook|instagram|youtube|youtu|linkedin|whatsapp|wa|twitter|x|google|goo|bit|linktr)\.(?:com|be|me|gl|ly|ee)$/i;

function website(value: string) {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : "https://" + value);
    const valid = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) && !otherSites.test(url.hostname);
    return valid && url.href.length <= 300 ? url.href.replace(/\/$/, "") : undefined;
  } catch {
    return undefined;
  }
}

/** Turns one quoted value into form values, or nothing when it does not fit. */
function toForm(field: (typeof readFields)[number], value: string, excerpt: string): Suggestion[] {
  const one = (name: DraftField, v: string | undefined) => (v ? [{ field: name, value: v, excerpt }] : []);
  switch (field) {
    case "investment": {
      const range = parseRupees(value);
      if (!range) return [];
      if (range.min !== range.max)
        return [...one("minInvestment", String(range.min)), ...one("maxInvestment", String(range.max))];
      const before = excerpt.slice(0, excerpt.toLowerCase().indexOf(value.toLowerCase()));
      const after = excerpt.slice(before.length + value.length).trimStart().slice(0, 6);
      const isMaximum = upTo.test(before.slice(-20)) || /^(?:तक|સુધી)/.test(after);
      return one(isMaximum ? "maxInvestment" : "minInvestment", String(range.min));
    }
    case "franchiseFee": {
      // A fee with a range has no single figure to put in the form.
      const range = parseRupees(value);
      return one(field, range && range.min === range.max ? String(range.min) : undefined);
    }
    case "outletsCount": {
      const count = value.match(/\d[\d,]*/)?.[0].replace(/,/g, "");
      return one(field, count && count.length <= 7 ? String(Number(count)) : undefined);
    }
    case "website":
      return one(field, website(value));
    default:
      return one(field, value.trim().length <= limits[field] ? value.trim() : undefined);
  }
}

/** Keeps values quoted from the text, then lets the pattern rules fill in the
 * figures and the web address the model left out. `text` must be redacted. */
export function buildDraft(text: string, reading: ListingReading | undefined): ListingDraft {
  const document = literal(text);
  const inText = (excerpt: string) => document.includes(literal(excerpt));
  const suggestions: Suggestion[] = [];
  const add = (found: Suggestion[]) => {
    for (const s of found) if (!suggestions.some((x) => x.field === s.field)) suggestions.push(s);
  };
  for (const v of reading?.values ?? [])
    if (inText(v.excerpt) && literal(v.excerpt).includes(literal(v.value)))
      add(toForm(v.field, v.value, v.excerpt));
  if (reading?.category && inText(reading.category.excerpt))
    add([{ field: "category", value: reading.category.name, excerpt: reading.category.excerpt }]);

  const investmentRead = suggestions.some((s) => /Investment$/.test(s.field));
  for (const term of buildReport(text, undefined, undefined).terms) {
    if (!term.value) continue;
    if (term.field === "investment" ? !investmentRead : term.field === "franchiseFee" || term.field === "area")
      add(toForm(term.field as "investment" | "franchiseFee" | "area", term.value, term.excerpt));
  }
  for (const [found] of text.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'(),]+/gi))
    add(toForm("website", found.replace(/[.।;:]+$/, ""), found));

  suggestions.sort((a, b) => draftFields.indexOf(a.field) - draftFields.indexOf(b.field));
  return { usedModel: Boolean(reading), suggestions };
}
