/**
 * Prepares unverified profiles for brands whose franchise offer is documented only
 * by a public third-party page. See "Owner's decision" in docs/PRODUCT_CONTEXT.md.
 *
 * Each entry names the page and quotes the passage it relies on. This command reads
 * the page again and refuses the entry unless that passage is there, names a
 * franchise and contains every figure. It reads the brand's own site for a logo and
 * picture, checks for duplicates, and writes a manifest for franchise:publish. It
 * publishes nothing, and nothing it writes can be verified.
 *
 *   npm run franchise:reported -- --input entries.json --out manifest.json
 */
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { load } from "cheerio";
import { getDomain } from "tldts";
import { z } from "zod";
import { brandSchema, categories, httpUrl } from "../../lib/catalog";
import { parseRupees } from "../../lib/offer/check";
import { headerLogo, isImage, isMark, isPlaceholder, namesBrand } from "./brand-images";
import { readCover, readLogo } from "./extract";
import { html, refreshPolicies } from "./http";
import { match } from "./identity";
import { manifestSchema } from "./manifest";
import { flushPolicies, hostsOf, loadPolicies, startScreening } from "./policy";
import { distinctBrandScope } from "./programmes";
import { connect, editorApi, identitiesOverApi } from "./store";

const entrySchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(160),
  category: z.enum(categories),
  subcategory: z.string().optional(),
  /** What the brand is, in our own words. The reported-only notice is added here. */
  about: z.string().min(20).max(400),
  website: httpUrl,
  source: httpUrl,
  publisher: z.string().min(2).max(80),
  /** Copied exactly from the page. */
  quote: z.string().min(20).max(600),
  /** Each copied exactly from the quote. Leave one out when the page contradicts itself. */
  investment: z.string().optional(),
  area: z.string().optional(),
  royalty: z.string().optional(),
  fee: z.string().optional(),
  type: z.enum(["fofo", "foco", "coco", "cofo"]).optional(),
  /** For a brand on its operator's domain: the listed brands it was told apart from,
   * and the operator's page naming this one. */
  sharedWebsite: z
    .strictObject({ differentFrom: z.array(z.string()).min(1), source: httpUrl })
    .optional(),
});
type Entry = z.infer<typeof entrySchema>;

const log = (event: string, details: object = {}) => console.log(JSON.stringify({ event, ...details }));
const plain = (value: string) => value.normalize("NFKC").replace(/[\s\u00a0]+/g, " ").trim().toLowerCase();
const visible = (body: string) => {
  const $ = load(body);
  $("script,style,noscript").remove();
  // Table cells and headings run together in textContent, so each ends in a space.
  $("td,th,p,li,h1,h2,h3,h4,tr,div,br").append(" ");
  return plain($("body").text());
};

async function prepare(entry: Entry) {
  const today = new Date().toISOString().slice(0, 10);
  const text = visible((await html(entry.source)).body);
  const quote = plain(entry.quote);
  if (!text.includes(quote)) throw Error("The quoted passage is not on the source page");
  if (!/franchis/.test(quote)) throw Error("The quoted passage does not mention a franchise");
  if (!/\bindia\b/.test(text)) throw Error("The source page does not refer to India");
  for (const figure of [entry.investment, entry.area, entry.royalty, entry.fee])
    if (figure && !quote.includes(plain(figure))) throw Error("Not in the quoted passage: " + figure);
  const investment = entry.investment ? parseRupees(entry.investment) : undefined;
  const fee = entry.fee ? parseRupees(entry.fee) : undefined;
  if (entry.investment && !investment) throw Error("The investment could not be read");
  if (entry.fee && (!fee || fee.min !== fee.max)) throw Error("The fee is not one amount");

  if (entry.sharedWebsite && !visible((await html(entry.sharedWebsite.source)).body).includes(plain(entry.name)))
    throw Error("The operator's page does not name the brand");

  const site = getDomain(entry.website, { allowPrivateDomains: true });
  const home = await html(entry.website);
  if (!site || getDomain(home.url, { allowPrivateDomains: true }) !== site)
    throw Error("The website leads to another domain");
  if (isPlaceholder(home.body)) throw Error("The website is empty, parked or not set up");
  if (!namesBrand(home.body, site, entry.name)) throw Error("The website does not name the brand");
  const mark = readLogo(home.body, home.url) ?? headerLogo(home.body, home.url);
  const logo = mark && (await isImage(mark, "logo")) ? mark : undefined;
  const picture = readCover(home.body, home.url, logo);
  const cover = picture && !isMark(picture) && (await isImage(picture, "cover")) ? picture : undefined;

  const profile = brandSchema.parse({
    slug: entry.slug,
    name: entry.name,
    category: entry.category,
    ...(entry.subcategory ? { subcategory: entry.subcategory } : {}),
    description:
      entry.about.trim() +
      ` Franchise details here are as reported by ${entry.publisher}. ${entry.name} has not confirmed them, so check with the brand before paying anything.`,
    website: entry.website,
    ...(logo ? { logo: { src: logo, source: entry.website, alt: entry.name + " logo" } } : {}),
    ...(cover ? { cover: { src: cover, source: entry.website, alt: entry.name + " image from its own site" } } : {}),
    locations: [],
    territories: [],
    models: [
      {
        name: "Reported franchise offer",
        ...(investment ? { minInvestment: investment.min, maxInvestment: investment.max } : {}),
        ...(fee ? { fee: fee.min } : {}),
        ...(entry.area ? { area: entry.area } : {}),
        ...(entry.royalty ? { royalty: entry.royalty } : {}),
        ...(entry.type ? { type: entry.type } : {}),
        source: entry.source,
      },
    ],
    sources: [
      { label: `Reported by ${entry.publisher}, not confirmed by the brand`, url: entry.source, checked: today },
      { label: "Brand website", url: entry.website, checked: today },
      ...(entry.sharedWebsite
        ? [{ label: "Operator's brand list", url: entry.sharedWebsite.source, checked: today }]
        : []),
    ],
  });
  return {
    profile,
    revision: 0,
    evidenceReview:
      `Prepared on ${today} under the owner's decision to list reported brands as unverified. ` +
      `${entry.source} was read under the site's robots policy and terms and contains this passage: "${entry.quote}". ` +
      `It is a third-party report; the brand has not confirmed it. The brand's own website was reachable and names the brand. ` +
      `Figures are copied from that passage and nothing was estimated.`,
    publishAs: "unverified" as const,
    basis: "identity_and_india_scope" as const,
    ...(entry.sharedWebsite ? { sharedWebsite: entry.sharedWebsite } : {}),
  };
}

async function main() {
  const { values } = parseArgs({ options: { input: { type: "string" }, out: { type: "string" } } });
  if (!values.input || !values.out) throw Error("Supply --input and --out");
  const entries = z.array(entrySchema).min(1).max(60).parse(JSON.parse(await readFile(values.input, "utf8")));
  const db = await connect();
  const ready = [];
  try {
    refreshPolicies();
    startScreening();
    await loadPolicies(db, hostsOf(entries.flatMap((e) => [e.website, e.source])));
    const known = await identitiesOverApi(editorApi(), db);
    const results = await Promise.all(
      entries.map(async (entry) => {
        try {
          const others = entry.sharedWebsite
            ? distinctBrandScope(entry, known, entry.sharedWebsite.differentFrom)
            : known;
          const found = match({ name: entry.name, slug: entry.slug, url: entry.website, source: entry.website }, others);
          if (found.slug || found.ambiguous) throw Error("Already in the catalogue, or too close to a brand that is");
          const limit = new Promise<never>((_, reject) => setTimeout(() => reject(Error("Site too slow")), 50_000).unref());
          return await Promise.race([prepare(entry), limit]);
        } catch (error) {
          log("held", { slug: entry.slug, reason: (error instanceof Error ? error.message : String(error)).slice(0, 300) });
          return undefined;
        }
      }),
    );
    for (const item of results) {
      if (!item) continue;
      ready.push(item);
      const { slug, logo, cover, models } = item.profile;
      log("ready", { slug, logo: Boolean(logo), cover: Boolean(cover), model: models[0] });
    }
    await flushPolicies(db);
  } finally {
    await db.end();
  }
  if (ready.length) await writeFile(values.out, JSON.stringify(manifestSchema.parse(ready), null, 1));
  log("reported_complete", { ready: ready.length, held: entries.length - ready.length, out: ready.length ? values.out : null });
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log("reported_failed", { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
  });
