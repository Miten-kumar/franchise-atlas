/** Scores the advisor on sentences written the way visitors write them.
 *
 *   npm run advisor:eval                 live published catalogue, no AI
 *   npm run advisor:eval -- --offline    bundled catalogue, no network
 *   npm run advisor:eval -- --ai 6       also asks the model about 6 cases (paid)
 *   npm run advisor:eval -- --failures   lists every case that went wrong
 *
 * Reads with the publishable key only and writes nothing. */
import { createClient } from "@supabase/supabase-js";
import { readOptions } from "../../lib/ai-read";
import type { Brand } from "../../lib/catalog";
import { validateAnswer } from "../../lib/advisor/answer";
import { requestExplanation } from "../../lib/advisor/explain";
import { shortlist } from "../../lib/advisor/shortlist";
import { templateAnswer } from "../../lib/advisor/template";
import bundled from "../../data/brands.json";
import fixture from "../../tests/fixtures/advisor-eval.json";

export type EvalCase = {
  q: string;
  lang: string;
  expect: { budget?: number; city?: string; state?: string; category?: string; area?: number };
  brands?: string[];
  outOfScope?: boolean;
};
export const cases = fixture as EvalCase[];

export const bundledBrands = () =>
  bundled.map((b) => ({ ...b, status: "published", reviewed: false, confirmation: null }) as unknown as Brand);

const same = (a: string | undefined, b: string | undefined) => a?.toLowerCase() === b?.toLowerCase();

/** What went wrong with one case, checked against the brand itself rather
 * than against the filters that chose it. Empty means the case is right. */
export function problems(item: EvalCase, brands: Brand[], names: string[]) {
  const { profile, intent, packs } = shortlist(item.q, brands, names);
  const found: string[] = [];
  if (item.outOfScope) return { packs, found: packs.length ? ["answered a question that is not about franchises"] : found };
  const { expect } = item;
  for (const [name, wanted, got] of [
    ["budget", expect.budget, profile.budget],
    ["city", expect.city, profile.city],
    ["state", expect.state, profile.state],
    ["category", expect.category, profile.category],
    ["area", expect.area, profile.areaSqft],
  ] as const)
    if (wanted !== got) found.push(`${name}: wanted ${wanted ?? "nothing"}, read ${got ?? "nothing"}`);
  if ((item.brands ?? []).join() !== intent.brands.join())
    found.push(`brands: wanted ${item.brands ?? "none"}, read ${intent.brands.join() || "none"}`);
  const bySlug = new Map(brands.map((b) => [b.slug, b]));
  for (const pack of packs) {
    const brand = bySlug.get(pack.slug)!;
    const starts = brand.models.map((m) => m.minInvestment ?? m.maxInvestment).filter((n) => n != null);
    if (item.brands && !item.brands.includes(brand.name)) found.push(brand.name + " was not asked for");
    if (expect.budget && !starts.some((n) => n <= expect.budget!)) found.push(brand.name + " is over budget");
    if (expect.category && brand.category !== expect.category) found.push(brand.name + " is " + brand.category);
    const places = [...brand.locations, ...brand.territories];
    if (expect.state && !places.some((p) => p.state === expect.state && (!expect.city || !p.city || same(p.city, expect.city))))
      found.push(brand.name + " has no record in " + (expect.city ?? expect.state));
  }
  return { packs, found };
}

export async function liveBrands() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw Error("Set the public Supabase address and key, or pass --offline.");
  const db = createClient(url, key, { auth: { persistSession: false } });
  const all: Brand[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await db
      .from("brands")
      .select("slug,profile,status,reviewed,confirmation,outlet_locations(state,city,source),franchise_territories(state,city,status,source)")
      .eq("status", "published")
      .order("slug")
      .range(from, from + 499);
    if (error) throw Error("Could not read the catalogue: " + error.message);
    all.push(
      ...data.map(
        (r) =>
          ({
            ...r.profile,
            slug: r.slug,
            status: r.status,
            reviewed: r.reviewed,
            confirmation: r.confirmation,
            locations: r.outlet_locations,
            territories: r.franchise_territories.map((t) => ({ ...t, city: t.city ?? undefined })),
          }) as unknown as Brand,
      ),
    );
    if (data.length < 500) return all;
  }
}

async function main() {
  const brands = process.argv.includes("--offline") ? bundledBrands() : await liveBrands();
  const names = [...new Set([...brands.map((b) => b.name), ...bundled.map((b) => b.name)])];
  const results = cases.map((item) => ({ item, ...problems(item, brands, names) }));
  const count = (list: typeof results) => `${list.filter((r) => !r.found.length).length} of ${list.length}`;
  console.log(`${brands.length} brands, ${cases.length} cases`);
  console.log("  right              " + count(results));
  for (const lang of [...new Set(cases.map((c) => c.lang))])
    console.log("  " + lang.padEnd(19) + count(results.filter((r) => r.item.lang === lang)));
  console.log("  out of scope       " + count(results.filter((r) => r.item.outOfScope)));
  console.log("  asked, no brand    " + results.filter((r) => !r.item.outOfScope && !r.packs.length).length);
  if (process.argv.includes("--failures"))
    for (const r of results) if (r.found.length) console.log("\n" + r.item.q + "\n  " + r.found.join("\n  "));

  const at = process.argv.indexOf("--ai");
  if (at < 0) return;
  const options = readOptions();
  if (!options) throw Error("AI is turned off in this environment.");
  const usable = results.filter((r) => r.packs.length);
  const wanted = Math.min(Number(process.argv[at + 1]) || 6, 20, usable.length);
  const totals = { answers: 0, plain: 0, droppedPoints: 0, droppedPicks: 0 };
  const times: number[] = [];
  await Promise.all(
    Array.from({ length: wanted }, (_, i) => usable[Math.floor((i * usable.length) / wanted)]).map(async ({ item, packs }) => {
      const start = Date.now();
      try {
        const answer = await requestExplanation(item.q, packs, options);
        times.push(Date.now() - start);
        const plain = templateAnswer(packs).summary;
        const checked = validateAnswer(answer, packs, item.q, plain);
        totals.answers++;
        if (!checked.picks.length || checked.summary === plain) totals.plain++;
        totals.droppedPoints += checked.droppedPoints;
        totals.droppedPicks += checked.droppedPicks;
        console.log("\n" + item.q + "\n  " + checked.summary + "\n  " + (checked.picks[0]?.reasons[0]?.text ?? "no pick kept") + "\n  asks: " + checked.followUp);
      } catch (error) {
        console.log("\n" + item.q + "\n  failed: " + String(error));
      }
    }),
  );
  console.log(`\nAI: ${totals.answers} of ${wanted} answered, ${totals.plain} fell back to plain wording`);
  console.log(`  unsupported points removed ${totals.droppedPoints}, picks removed ${totals.droppedPicks}, slowest ${Math.max(0, ...times)} ms`);
}

if (process.argv[1]?.endsWith("advisor-eval.ts"))
  main().catch((error) => {
    console.error(String(error));
    process.exitCode = 1;
  });
