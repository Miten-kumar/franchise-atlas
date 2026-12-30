/**
 * Adds the prices and outlet cities that a published brand's own website states.
 *
 *   npm run franchise:details -- --unverified --out found.json
 *   npm run franchise:details -- --only slugs.json --out found.json
 *   npm run franchise:details -- --approved chosen.json --apply --backup before.json
 *
 * The first two only report. Someone reads the list, with the passage each value came
 * from, and removes what is wrong. --approved then saves what is left, after writing
 * the profiles as they were to --backup. Pages are read under the site's robots policy
 * and terms, and nothing is estimated. A saved brand keeps its standing, except where
 * the entry says `"standing": "unverified"`. Nothing here can verify a brand.
 *
 * Figures already on a profile are left alone unless the entry's `replaces` repeats
 * them, one item per format, which is how a wrong price is corrected. `fills` names
 * formats already on the profile and adds only the figures they do not have.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { load } from "cheerio";
import { getDomain } from "tldts";
import { z } from "zod";
import { brandSchema, httpUrl, states, type Profile } from "../../lib/catalog";
import { isPlaceholder } from "./brand-images";
import { html, refreshPolicies } from "./http";
import { fillBlanks, labelledFigures, type Figures } from "./models";
import { isOutletPage, outletCities, type OutletCity } from "./outlets";
import { flushPolicies, hostsOf, loadPolicies, startScreening } from "./policy";
import { connect } from "./store";

const { values: a } = parseArgs({
  options: {
    only: { type: "string" },
    unverified: { type: "boolean" },
    out: { type: "string" },
    "max-seconds": { type: "string" },
    approved: { type: "string" },
    apply: { type: "boolean" },
    backup: { type: "string" },
  },
});
const log = (event: string, details: object = {}) => console.log(JSON.stringify({ event, ...details }));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 160);
const owner = (url: string) => getDomain(url, { allowPrivateDomains: true });
const today = new Date().toISOString().slice(0, 10);

const figuresSchema = z.strictObject({
  minInvestment: z.number().positive().optional(),
  maxInvestment: z.number().positive().optional(),
  fee: z.number().positive().optional(),
  royalty: z.string().optional(),
  area: z.string().optional(),
  staff: z.string().optional(),
});
const entrySchema = z.object({
  slug: z.string(),
  figures: figuresSchema.optional(),
  /** For a page that states several named formats, each with its own figures. */
  models: z.array(figuresSchema.extend({ name: z.string().min(2).max(120) })).min(1).max(8).optional(),
  /** Corrects figures already on the profile. Give them exactly as they stand now, so
   * that an entry written against an older profile is refused. */
  replaces: z.array(figuresSchema).min(1).max(8).optional(),
  /** Adds figures to formats already on the profile, by name, where they are blank. */
  fills: z.array(figuresSchema.extend({ name: z.string().min(2).max(120) })).min(1).max(8).optional(),
  page: httpUrl.optional(),
  cities: z.array(z.object({ city: z.string().min(2), state: z.enum(states), source: httpUrl })).optional(),
  standing: z.literal("unverified").optional(),
});
type Row = {
  slug: string;
  revision: number;
  status: string;
  reviewed: boolean;
  confirmation: unknown;
  profile: Omit<Profile, "slug" | "locations" | "territories">;
  outlet_locations: Profile["locations"];
  franchise_territories: (Omit<Profile["territories"][number], "city"> & { city: string | null })[];
};
const columns =
  "slug,revision,status,reviewed,confirmation,profile,outlet_locations(state,city,source),franchise_territories(state,city,status,source)";
const figuresOf = (m: Figures) => {
  const { minInvestment, maxInvestment, fee, royalty, area, staff } = m;
  return Object.fromEntries(Object.entries({ minInvestment, maxInvestment, fee, royalty, area, staff }).filter(([, v]) => v !== undefined));
};
const noFigures = { minInvestment: undefined, maxInvestment: undefined, fee: undefined, royalty: undefined, area: undefined, staff: undefined };
const hasFigures = (m: Figures) => Object.keys(figuresOf(m)).length > 0;

function editorApi() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw Error("Supabase editorial access is required");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function published() {
  const editor = editorApi();
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await editor.from("brands").select(columns).eq("status", "published").order("slug").range(rows.length, rows.length + 499);
    if (error) throw Error(error.message);
    rows.push(...(data as unknown as Row[]));
    if (data.length < 500) return rows;
  }
}

/** The passages that carry an amount, so a reader can check a figure against them. */
function passages(body: string) {
  const $ = load(body);
  $("script,style,noscript,nav,header,footer,form").remove();
  $("td,th,p,li,h1,h2,h3,h4,h5,h6,tr,div,br,span").append(" ");
  const text = $("body").text().replace(/\s+/g, " ");
  return [...text.matchAll(/.{0,70}(?:₹|\brs\.?\s?\d|\binr\b|\blakhs?\b|\blacs?\b|\bcrores?\b|royalty|sq\.?\s?ft).{0,70}/gi)].slice(0, 8).map((m) => m[0].trim());
}

async function look(row: Row, signal: AbortSignal) {
  const { profile } = row;
  const site = owner(profile.website);
  if (!site) throw Error("no website domain");
  const own = (url: string) => owner(url) === site && !/\.pdf$/i.test(new URL(url).pathname);
  // Which format a loose figure belongs to is known only when there is one format.
  const wantsFigures = profile.models.length === 1 && !hasFigures(profile.models[0]);
  const wantsCities = !row.outlet_locations.length;
  const pages = [...new Set([...profile.models.map((m) => m.source), profile.website, ...profile.sources.map((s) => s.url)])].filter(own).slice(0, 4);
  let figures: Figures | undefined;
  let page = "";
  let passage: string[] = [];
  let reason = "";
  // Amounts the figure reader could not place, for a person to read.
  let amounts: { unplaced: string[]; page: string } | undefined;
  const cities = new Map<string, OutletCity>();
  for (let i = 0; i < pages.length && i < 8 && !signal.aborted; i++)
    try {
      const read = await html(pages[i]);
      if (!own(read.url)) throw Error("leads to another domain");
      if (isPlaceholder(read.body)) throw Error("empty, parked or taken over");
      const links = load(read.body);
      if (pages.length < 8)
        links("a[href]").each((_, link) => {
          try {
            const next = new URL(links(link).attr("href")!, read.url);
            next.hash = "";
            if (next.protocol !== "https:" || !own(next.href) || pages.includes(next.href) || pages.length >= 8) return;
            if ((wantsCities && isOutletPage(next.href)) || (wantsFigures && /franchis/i.test(next.pathname))) pages.push(next.href);
          } catch {
            // Not an address.
          }
        });
      if (wantsFigures && !figures) {
        const $ = load(read.body);
        $("script,style,noscript,nav,footer,header,form,aside").remove();
        const stated = labelledFigures($);
        const seen = passages(read.body);
        if (hasFigures(stated)) [figures, page, passage] = [stated, pages[i], seen];
        else if (!amounts && /franchis/i.test(pages[i] + seen.join()) && seen.some((s) => /invest|franchise fee|set-?up cost|\broyalty\b.{0,12}\d/i.test(s)))
          amounts = { unplaced: seen, page: pages[i] };
      }
      if (wantsCities) for (const c of outletCities(load(read.body), pages[i])) if (!cities.has(c.state + c.city)) cities.set(c.state + c.city, c);
    } catch (error) {
      reason = message(error);
    }
  if (!figures && !cities.size && !amounts) throw Error(reason || "nothing stated");
  return {
    slug: row.slug,
    name: profile.name,
    ...(figures ? { figures, page, passage } : (amounts ?? {})),
    ...(cities.size ? { cities: [...cities.values()] } : {}),
  };
}

async function report() {
  if (!a.out || Boolean(a.only) === Boolean(a.unverified)) throw Error("Supply --out, and either --only FILE or --unverified");
  const only = a.only ? new Set(z.array(z.string()).min(1).parse(JSON.parse(await readFile(a.only, "utf8")))) : undefined;
  const all = await published();
  // One operator's site for several brands does not say whose figures these are.
  const shared = new Map<string, number>();
  for (const { profile } of all) {
    const site = owner(profile.website);
    if (site) shared.set(site, (shared.get(site) ?? 0) + 1);
  }
  const order = (slug: string) => createHash("md5").update(slug).digest("hex");
  const queue = all
    .filter((r) => (only ? only.has(r.slug) : !r.reviewed) && !r.confirmation && shared.get(owner(r.profile.website) ?? "") === 1)
    .sort((x, y) => order(x.slug).localeCompare(order(y.slug)));
  const stopAt = Date.now() + Math.min(Math.max(Number(a["max-seconds"] ?? 900), 20), 7200) * 1000;
  const db = await connect();
  const found: object[] = [];
  const skipped: Record<string, number> = {};
  let read = 0;
  try {
    refreshPolicies();
    startScreening();
    await loadPolicies(db, hostsOf(queue.map((r) => r.profile.website)));
    log("details_started", { brands: queue.length });
    await Promise.all(
      Array.from({ length: 16 }, async () => {
        while (queue.length && Date.now() < stopAt) {
          const row = queue.shift()!;
          read++;
          const signal = AbortSignal.timeout(60_000);
          const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(Error("site too slow")), { once: true }));
          try {
            found.push(await Promise.race([look(row, signal), late]));
          } catch (error) {
            skipped[message(error)] = (skipped[message(error)] ?? 0) + 1;
          }
        }
      }),
    );
    await writeFile(a.out, JSON.stringify(found, null, 1));
    await flushPolicies(db);
  } finally {
    await db.end().catch(() => undefined);
  }
  const top = Object.fromEntries(Object.entries(skipped).sort((x, y) => y[1] - x[1]).slice(0, 12));
  log("details_complete", { read, left: queue.length, found: found.length, out: a.out, skipped: top });
}

async function save(file: string) {
  if (a.apply && !a.backup) throw Error("--approved --apply needs --backup FILE");
  const editor = editorApi();
  const entries = z.array(entrySchema).min(1).parse(JSON.parse(await readFile(file, "utf8")));
  const wanted = new Map(entries.map((e) => [e.slug, e]));
  if (wanted.size !== entries.length) throw Error("A brand is listed twice");
  const rows = (await published()).filter((r) => wanted.has(r.slug));
  if (a.apply) await writeFile(a.backup!, JSON.stringify(rows, null, 1), { flag: "wx" });
  const totals = { figures: 0, cities: 0, unverified: 0, saved: 0 };
  const held: { slug: string; reason: string }[] = entries.filter((e) => !rows.some((r) => r.slug === e.slug)).map((e) => ({ slug: e.slug, reason: "not published" }));
  const queue = [...rows];
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let row = queue.shift(); row; row = queue.shift()) {
        const { slug, profile } = row;
        try {
          const { figures, models, replaces, fills, page, cities, standing } = wanted.get(slug)!;
          const stated = models ?? (figures ? [{ ...figures, name: profile.models[0]?.name }] : undefined);
          if (row.confirmation) throw Error("a representative confirmed this profile");
          const site = owner(profile.website);
          const cited = [...(stated || fills ? [page ?? ""] : []), ...(cities ?? []).map((c) => c.source)];
          if (cited.some((url) => !url || owner(url) !== site)) throw Error("a page is not on the brand's own site");
          if (figures && models) throw Error("give either figures or models");
          if (fills && (stated || replaces)) throw Error("fills cannot be combined with other figures");
          if (replaces) {
            if (!stated) throw Error("a correction needs the new figures");
            if (!isDeepStrictEqual(replaces, profile.models.map(figuresOf))) throw Error("the profile's figures are not the ones to be corrected");
          } else if (stated && (profile.models.length !== 1 || hasFigures(profile.models[0]))) throw Error("the profile already has figures or several formats");
          if (cities?.length && row.outlet_locations.length) throw Error("the profile already has cities");
          const known = new Set(profile.sources.map((s) => s.url));
          const sources = [...profile.sources, ...[...new Set(cited)].filter((url) => !known.has(url)).map((url) => ({ label: "Brand website", url, checked: today }))];
          const data = brandSchema.parse({
            ...profile,
            slug,
            sources,
            ...(stated ? { models: stated.map((m) => ({ ...(models ? {} : { ...profile.models[0], ...noFigures }), ...m, source: page })) } : {}),
            ...(fills ? { models: fillBlanks(profile.models, fills, page!) } : {}),
            locations: cities?.length ? cities : row.outlet_locations,
            territories: row.franchise_territories.map(({ city, ...t }) => (city ? { ...t, city } : t)),
          });
          if (a.apply) {
            const { error } = await editor.rpc("save_brand", {
              p_data: data, p_status: row.status, p_reviewed: row.reviewed && !standing, p_revision: row.revision,
            });
            if (error) throw Error(error.message);
            totals.saved++;
          }
          if (stated || fills) totals.figures++;
          if (cities?.length) totals.cities++;
          if (standing && row.reviewed) totals.unverified++;
        } catch (error) {
          held.push({ slug, reason: message(error) });
        }
      }
    }),
  );
  log("details_saved", { apply: Boolean(a.apply), ...totals, held });
}

(a.approved ? save(a.approved) : report())
  .then(() => process.exit(0))
  .catch((error) => {
    log("details_failed", { error: message(error) });
    process.exit(1);
  });
