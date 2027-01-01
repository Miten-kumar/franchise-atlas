/**
 * Prepares unverified profiles for names the collector found but could not list,
 * because the brand's own website offers a franchise without spelling out the terms.
 * See "Owner's decision" in docs/PRODUCT_CONTEXT.md.
 *
 * It works in two steps, with a person or agent reading the list in between.
 *
 *   npm run franchise:leads -- --find candidates.jsonl
 *   npm run franchise:leads -- --find candidates.jsonl --sites names.json
 *   npm run franchise:leads -- --input chosen.json --out manifest.json
 *
 * The first step reads the website of every held lead that is not in the catalogue
 * and keeps those whose own page offers a franchise in India. A site already in the
 * file is not read again, so an interrupted run continues. With --sites it reads the
 * given [{ name, url }] list instead of the held leads. The second step takes the
 * entries chosen from it, reads the page again and writes a manifest for
 * franchise:publish. A site whose robots file asks for a long wait between pages needs
 * more time than usual: give it with --seconds. Nothing is estimated, nothing is published here, and nothing it
 * writes can be verified.
 */
import { existsSync } from "node:fs";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { load } from "cheerio";
import type pg from "pg";
import { getDomain } from "tldts";
import { z } from "zod";
import { brandSchema, categories, httpUrl } from "../../lib/catalog";
import { contactPage, headerLogo, isImage, isIndian, isMark, isPlaceholder, namesBrand, offersFranchise } from "./brand-images";
import { readCover, readLogo } from "./extract";
import { html, refreshPolicies } from "./http";
import { match } from "./identity";
import { manifestSchema } from "./manifest";
import { flushPolicies, hostsOf, loadPolicies, startScreening } from "./policy";
import { connect, editorApi, identitiesOverApi } from "./store";

const entrySchema = z.strictObject({
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  name: z.string().min(1).max(160),
  category: z.enum(categories),
  subcategory: z.string().optional(),
  /** What the brand is, in our own words, from its own page. */
  about: z.string().min(20).max(400),
  website: httpUrl,
  /** The brand's own page that offers the franchise. */
  page: httpUrl,
});
type Entry = z.infer<typeof entrySchema>;

const log = (event: string, details: object = {}) => console.log(JSON.stringify({ event, ...details }));
const owner = (url: string) => getDomain(url, { allowPrivateDomains: true });
const message = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 200);
const today = new Date().toISOString().slice(0, 10);

function within<T>(work: Promise<T>, seconds: number) {
  const limit = new Promise<never>((_, reject) => setTimeout(() => reject(Error("Site too slow")), seconds * 1000).unref());
  return Promise.race([work, limit]);
}

async function find(db: pg.Client, file: string, list?: string) {
  const known = await identitiesOverApi(editorApi(), db);
  const listed = new Set(known.map((b) => (b.website ? owner(b.website) : undefined)));
  const done = new Set(
    existsSync(file)
      ? (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { site: string }).site)
      : [],
  );
  const held = `select name,url,payload->>'category' category from private.collection_leads
     where brand_slug is null and url like 'https://%' and verification<>'official_evidence' order by key`;
  const rows = list
    ? z.array(z.object({ name: z.string(), url: httpUrl, category: z.string().optional() })).parse(JSON.parse(await readFile(list, "utf8")))
    : (await db.query<{ name: string | null; url: string; category: string | null }>(held)).rows;
  const sites = new Map<string, { names: Set<string>; urls: Set<string>; category?: string }>();
  for (const { name, url, category } of rows) {
    const site = owner(url);
    if (!site || listed.has(site) || done.has(site) || /\.(?:gov|nic|bank)\.in$|\.pdf(?:$|[?#])/i.test(url)) continue;
    const entry = sites.get(site) ?? { names: new Set(), urls: new Set() };
    if (name) entry.names.add(name);
    entry.urls.add(url);
    entry.category ??= category ?? undefined;
    sites.set(site, entry);
  }
  // A site carrying many names is a directory or a news page, not one brand's own.
  const queue = [...sites].filter(([, entry]) => entry.names.size <= 3);
  log("leads_started", { sites: queue.length });
  let offered = 0;

  async function look(site: string, entry: { names: Set<string>; urls: Set<string>; category?: string }) {
    const first = [...entry.urls].sort((a, b) => Number(/franchis/i.test(b)) - Number(/franchis/i.test(a)));
    const pages = [...new Set([...first.slice(0, 2), `https://${site}/`])];
    let reason = "The website does not offer a franchise in India";
    let title = "";
    let about = "";
    for (let i = 0; i < pages.length && i < 5; i++) {
      try {
        const page = await html(pages[i]);
        if (owner(page.url) !== site) throw Error("The website leads to another domain");
        if (isPlaceholder(page.body)) throw Error("The website is empty, parked or taken over");
        const $ = load(page.body);
        title ||= $("title").first().text().replace(/\s+/g, " ").trim().slice(0, 160);
        about ||= ($('meta[name="description"]').attr("content") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
        const quote = isIndian(site, page.body) ? offersFranchise(page.body, page.url, true) : undefined;
        if (quote)
          return {
            page: page.url,
            quote,
            title,
            about,
            siteName: $('meta[property="og:site_name"]').attr("content")?.trim(),
          };
        $("a[href]").each((_, a) => {
          try {
            const link = new URL($(a).attr("href")!, page.url);
            link.hash = "";
            if (link.protocol === "https:" && owner(link.href) === site && /franchis/i.test(link.pathname) && !/\.pdf$/i.test(link.pathname) && !pages.includes(link.href))
              pages.push(link.href);
          } catch {
            // Not an address.
          }
        });
      } catch (error) {
        reason = message(error);
      }
    }
    throw Error(reason);
  }

  await Promise.all(
    Array.from({ length: 24 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [site, entry] = next;
        const names = [...entry.names];
        let result: object;
        try {
          const seen = await within(look(site, entry), 50);
          const close = names.map((name) => match({ name, url: seen.page, source: seen.page }, known)).find((m) => m.slug || m.ambiguous);
          result = { offer: true, names, category: entry.category, ...seen, ...(close ? { close: true } : {}) };
          offered++;
        } catch (error) {
          result = { offer: false, names, reason: message(error) };
        }
        await appendFile(file, JSON.stringify({ site, ...result }) + "\n");
      }
    }),
  );
  log("leads_complete", { offered, file });
}

async function prepare(entry: Entry) {
  const site = owner(entry.website);
  if (!site || owner(entry.page) !== site) throw Error("The franchise page is not on the brand's website");
  const page = await html(entry.page);
  if (owner(page.url) !== site) throw Error("The page leads to another domain");
  if (isPlaceholder(page.body)) throw Error("The page is empty, parked or taken over");
  if (!namesBrand(page.body, site, entry.name)) throw Error("The page does not name the brand");
  // The home page usually carries the better pictures, and the address or telephone
  // number that shows the brand is Indian.
  const home = await html(entry.website).catch(() => page);
  let indian = isIndian(site, page.body) || (owner(home.url) === site && isIndian(site, home.body));
  // Some brands give their address only on the contact page.
  const contact = indian ? undefined : (contactPage(page.body, page.url) ?? contactPage(home.body, home.url));
  if (contact) {
    const read = await html(contact).catch(() => undefined);
    indian = !!read && owner(read.url) === site && !isPlaceholder(read.body) && isIndian(site, read.body);
  }
  const quote = indian ? offersFranchise(page.body, page.url, true) : undefined;
  if (!quote) throw Error("The page does not offer a franchise in India");

  let logo: string | undefined;
  let cover: string | undefined;
  let logoPage = "";
  let coverPage = "";
  for (const [source, read] of [[entry.website, home], [entry.page, page]] as const) {
    if (owner(read.url) !== site) continue;
    const mark = logo ? undefined : (readLogo(read.body, read.url) ?? headerLogo(read.body, read.url));
    if (mark && (await isImage(mark, "logo"))) [logo, logoPage] = [mark, source];
    const picture = cover ? undefined : readCover(read.body, read.url, logo);
    if (picture && !isMark(picture) && (await isImage(picture, "cover"))) [cover, coverPage] = [picture, source];
  }
  return {
    profile: brandSchema.parse({
      slug: entry.slug,
      name: entry.name,
      category: entry.category,
      ...(entry.subcategory ? { subcategory: entry.subcategory } : {}),
      description:
        entry.about.trim() +
        " Its own website invites franchise enquiries. FranchiseDekho has not confirmed the current terms, so check with the brand before paying anything.",
      website: entry.website,
      ...(logo ? { logo: { src: logo, source: logoPage, alt: entry.name + " logo" } } : {}),
      ...(cover ? { cover: { src: cover, source: coverPage, alt: entry.name + " image from its own site" } } : {}),
      locations: [],
      territories: [],
      models: [{ name: "Franchise enquiry", source: entry.page }],
      sources: [...new Set([entry.page, entry.website])].map((url) => ({
        label: url === entry.page ? "Brand franchise page" : "Brand website",
        url,
        checked: today,
      })),
    }),
    revision: 0,
    evidenceReview:
      `Prepared on ${today} under the owner's decision to list known brands as unverified. ${entry.page} was read under the ` +
      `site's robots policy and terms: it names the brand and offers a franchise, and the site is an Indian one. It says: "${quote}". ` +
      `The franchise terms were not established and nothing was estimated.`,
    publishAs: "unverified" as const,
    basis: "identity_and_india_scope" as const,
  };
}

async function write(db: pg.Client, input: string, out: string, seconds: number) {
  const entries = z.array(entrySchema).min(1).max(200).parse(JSON.parse(await readFile(input, "utf8")));
  await loadPolicies(db, hostsOf(entries.flatMap((e) => [e.website, e.page])));
  const known = await identitiesOverApi(editorApi(), db);
  const ready: Awaited<ReturnType<typeof prepare>>[] = [];
  const queue = [...entries];
  await Promise.all(
    Array.from({ length: 14 }, async () => {
      for (let entry = queue.shift(); entry; entry = queue.shift()) {
        try {
          const found = match({ name: entry.name, slug: entry.slug, url: entry.website, source: entry.website }, known);
          if (found.slug || found.ambiguous) throw Error("Already in the catalogue, or too close to a brand that is");
          ready.push(await within(prepare(entry), seconds));
        } catch (error) {
          log("held", { slug: entry.slug, reason: message(error) });
        }
      }
    }),
  );
  if (ready.length) await writeFile(out, JSON.stringify(manifestSchema.parse(ready), null, 1));
  log("leads_prepared", { ready: ready.length, held: entries.length - ready.length, out: ready.length ? out : null });
}

async function main() {
  const { values } = parseArgs({
    options: { find: { type: "string" }, sites: { type: "string" }, input: { type: "string" }, out: { type: "string" }, seconds: { type: "string", default: "50" } },
  });
  if (!values.find && !(values.input && values.out)) throw Error("Supply --find, or --input and --out");
  const db = await connect();
  try {
    refreshPolicies();
    startScreening();
    if (values.find) {
      const listed = values.sites
        ? z.array(z.object({ url: httpUrl })).parse(JSON.parse(await readFile(values.sites, "utf8")))
        : undefined;
      await loadPolicies(db, listed && hostsOf(listed.map((x) => x.url)));
      await find(db, values.find, values.sites);
    } else await write(db, values.input!, values.out!, z.coerce.number().int().min(10).max(600).parse(values.seconds));
    await flushPolicies(db);
  } finally {
    await db.end();
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    log("leads_failed", { error: message(error) });
    process.exit(1);
  });
