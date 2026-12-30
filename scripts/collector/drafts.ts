/**
 * Prepares unverified profiles for drafts that stopped only because the franchise
 * terms were never spelled out. See "Owner's decision" in docs/PRODUCT_CONTEXT.md.
 *
 * It reads the brand's own cited page again and accepts the draft only when that page
 * names the brand, offers a franchise and refers to India. A draft without a model
 * gets one that states no terms. Nothing is estimated, nothing is published here, and
 * nothing it writes can be verified.
 *
 *   npm run franchise:drafts -- --out manifest.json [--slugs a,b] [--checked a,b]
 *
 * --checked names drafts whose possible duplicate a person compared and found to be the
 * draft itself. Without it a draft that may be a duplicate is left alone.
 */
import { writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getDomain } from "tldts";
import { brandSchema, type Profile } from "../../lib/catalog";
import { headerLogo, isImage, isIndian, isMark, isPlaceholder, namesBrand, offersFranchise } from "./brand-images";
import { readCover, readLogo } from "./extract";
import { html, refreshPolicies } from "./http";
import { manifestSchema } from "./manifest";
import { flushPolicies, loadPolicies, startScreening } from "./policy";
import { connect } from "./store";

type Row = {
  slug: string;
  revision: number;
  profile: Omit<Profile, "slug" | "locations" | "territories">;
  staged: boolean;
};
type Places = {
  revision: number;
  outlet_locations: Profile["locations"];
  franchise_territories: (Omit<Profile["territories"][number], "city"> & { city: string | null })[];
};
const log = (event: string, details: object = {}) => console.log(JSON.stringify({ event, ...details }));
const owner = (url: string) => getDomain(url, { allowPrivateDomains: true });
const today = new Date().toISOString().slice(0, 10);

async function prepare(row: Row, editor: SupabaseClient) {
  const { profile } = row;
  const site = owner(profile.website);
  if (!site) throw Error("No website domain");
  // Only the brand's own pages count here, the franchise page first.
  const pages = [...new Set([...profile.models.map((m) => m.source), ...profile.sources.map((s) => s.url)])]
    .filter((url) => owner(url) === site && !/\.pdf(?:$|[?#])/i.test(url))
    .sort((a, b) => Number(/franchis|partner/i.test(b)) - Number(/franchis|partner/i.test(a)))
    .slice(0, 3);
  if (!pages.length) throw Error("No page of the brand's own to read");
  let reason = "";
  let read: { url: string; body: string; at: string; quote: string } | undefined;
  for (const url of pages) {
    try {
      const page = await html(url);
      if (owner(page.url) !== site) throw Error("The page leads to another domain");
      if (isPlaceholder(page.body)) throw Error("The page is empty, parked or not set up");
      if (!namesBrand(page.body, site, profile.name)) throw Error("The page does not name the brand");
      const quote = offersFranchise(page.body, url, isIndian(site, page.body));
      if (!quote) throw Error("The page does not offer a franchise in India");
      read = { url, body: page.body, at: page.url, quote };
      break;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  if (!read) throw Error(reason);

  // Recorded outlets and territories are read the way the publisher reads them, so
  // that publishing carries them over unchanged.
  const places = await editor
    .from("brands")
    .select("revision,outlet_locations(state,city,source),franchise_territories(state,city,status,source)")
    .eq("slug", row.slug)
    .single<Places>();
  if (places.error) throw Error(places.error.message);
  if (places.data.revision !== row.revision) throw Error("The draft changed while it was being read");

  let { logo, cover } = profile;
  if (!logo) {
    const src = readLogo(read.body, read.at) ?? headerLogo(read.body, read.at);
    if (src && (await isImage(src, "logo"))) logo = { src, source: read.url, alt: profile.name + " logo" };
  }
  if (!cover) {
    const src = readCover(read.body, read.at, logo?.src);
    if (src && !isMark(src) && (await isImage(src, "cover")))
      cover = { src, source: read.url, alt: profile.name + " image from its own site" };
  }
  // A figure an editor has not settled is left out; the format's name stays.
  const models = (profile.models.length ? profile.models : [{ name: "Franchise enquiry", source: read.url }]).map((m) =>
    row.staged ? { name: m.name, source: m.source, ...(m.type ? { type: m.type } : {}) } : m,
  );
  const thin = profile.description.length < 60 || /documents? (?:a|the|its|that)|official (?:source|material|page)/i.test(profile.description);
  const kind = profile.subcategory ?? (profile.description.length < 40 ? profile.description : profile.category);
  const description = thin
    ? `${profile.name} is listed under ${kind}. Its own website invites franchise enquiries. FranchiseDekho has not confirmed the current terms, so check with the brand before paying anything.`
    : profile.description;
  return {
    profile: brandSchema.parse({
      ...profile,
      slug: row.slug,
      description,
      ...(logo ? { logo } : {}),
      ...(cover ? { cover } : {}),
      models,
      sources: profile.sources.some((s) => s.url === read.url)
        ? profile.sources.map((s) => (s.url === read.url ? { ...s, checked: today } : s))
        : [...profile.sources, { label: "Brand website", url: read.url, checked: today }],
      locations: places.data.outlet_locations,
      territories: places.data.franchise_territories.map(({ city, ...t }) => (city ? { ...t, city } : t)),
    }),
    revision: row.revision,
    evidenceReview:
      `Prepared on ${today} under the owner's decision to list known brands as unverified. ${read.url} was read under the ` +
      `site's robots policy and terms: it names the brand and offers a franchise in India. It says: "${read.quote}". ` +
      `The franchise terms were not established and nothing was estimated.`,
    publishAs: "unverified" as const,
    basis: "identity_and_india_scope" as const,
  };
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: "string" }, slugs: { type: "string" }, checked: { type: "string" } } });
  if (!values.out) throw Error("Supply --out");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const editorialKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !editorialKey) throw Error("Supabase editorial access is required");
  const editor = createClient(url, editorialKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const db = await connect();
  const ready: Awaited<ReturnType<typeof prepare>>[] = [];
  const held: Record<string, number> = {};
  try {
    refreshPolicies();
    startScreening();
    await loadPolicies(db);
    // A brand that may be a duplicate, or that an editor turned down, stays a draft.
    const { rows } = await db.query<Row>(
      `select b.slug,b.revision,b.profile,
         exists(select from private.collection_leads l join private.collection_fields f on f.lead_key=l.key where l.brand_slug=b.slug and f.disposition='staged') staged
       from public.brands b join private.collection_draft_readiness r on r.slug=b.slug
       where b.status='draft' and coalesce(r.decision,'')<>'reject'
         and not exists(select from private.collection_leads l where l.verification='ambiguous' and l.possible_matches @> array[b.slug] and b.slug<>all($2::text[]))
         and ($1::text[] is null or b.slug=any($1)) order by md5(b.slug)`,
      [values.slugs?.split(",") ?? null, values.checked?.split(",") ?? []],
    );
    log("drafts_started", { drafts: rows.length });
    const queue = [...rows];
    await Promise.all(
      Array.from({ length: 14 }, async () => {
        for (let row = queue.shift(); row; row = queue.shift()) {
          const { slug } = row;
          try {
            const limit = new Promise<never>((_, reject) => setTimeout(() => reject(Error("Site too slow")), 45_000).unref());
            ready.push(await Promise.race([prepare(row, editor), limit]));
          } catch (error) {
            const reason = (error instanceof Error ? error.message : String(error)).slice(0, 160);
            held[reason] = (held[reason] ?? 0) + 1;
            log("held", { slug, reason });
          }
        }
      }),
    );
    await flushPolicies(db);
  } finally {
    await db.end();
  }
  // The publisher takes at most 200 profiles at a time.
  const files: string[] = [];
  for (let i = 0; i < ready.length; i += 150) {
    const file = values.out.replace(/\.json$/, `-${i / 150 + 1}.json`);
    await writeFile(file, JSON.stringify(manifestSchema.parse(ready.slice(i, i + 150)), null, 1));
    files.push(file);
  }
  log("drafts_complete", { ready: ready.length, held, files });
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log("drafts_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  });
